# Tài liệu Thiết kế Kỹ thuật: Database Schema & Rust Workspace

Tài liệu này định nghĩa cấu trúc cơ sở dữ liệu PostgreSQL và kiến trúc Cargo Workspace cho hệ thống thư viện ảnh cá nhân (hiệu năng cao như Google Photos, chia sẻ linh hoạt như Flickr), làm nền tảng trực tiếp để triển khai API Upload và Worker xử lý ảnh.

---

## 1. Nguyên tắc thiết kế cốt lõi

* **Tách biệt File vật lý và Thực thể ảnh (CAS):** File gốc được lưu theo mã băm `BLAKE3` trong bảng `storage_objects`. Nếu upload ảnh trùng lặp, hệ thống chỉ tăng bộ đếm tham chiếu và tạo bản ghi mới trong `media_items`, không tốn thêm dung lượng lưu trữ.
* **UUIDv7 làm khóa chính:** Sử dụng UUIDv7 (sắp xếp theo thời gian) cho các bảng dữ liệu lớn giúp chỉ mục B-Tree của PostgreSQL không bị phân mảnh và tối ưu tốc độ ghi.
* **Keyset Pagination & Time-Bucket:** Truy vấn dòng thời gian dựa trên cặp `(taken_at DESC, id DESC)` thay vì `OFFSET/LIMIT`, đảm bảo tốc độ truy xuất ổn định dưới 10ms kể cả khi có hàng trăm nghìn ảnh.
* **Hàng đợi nội bộ (Postgres Job Queue):** Dùng bảng `processing_jobs` kết hợp `SELECT ... FOR UPDATE SKIP LOCKED` để điều phối worker xử lý ảnh mà không cần cài đặt thêm Redis hay RabbitMQ ở giai đoạn đầu.

---

## 2. Thiết kế Database Schema (PostgreSQL 16+)

### 2.1. Khởi tạo Extension và Kiểu dữ liệu (ENUM)

```sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
-- Tùy chọn: Bật PostGIS nếu muốn truy vấn bán kính trên bản đồ ảnh
-- CREATE EXTENSION IF NOT EXISTS "postgis";

CREATE TYPE media_status AS ENUM ('pending', 'processing', 'ready', 'failed');
CREATE TYPE variant_type AS ENUM ('thumb_sm', 'preview', 'large');
CREATE TYPE share_target_type AS ENUM ('media', 'album');
CREATE TYPE share_privacy AS ENUM ('public', 'unlisted', 'protected');
CREATE TYPE job_status AS ENUM ('queued', 'running', 'completed', 'failed');

```

### 2.2. Bảng lõi: Người dùng, Lưu trữ vật lý & Ảnh

```sql
-- 1. Người dùng
CREATE TABLE users (
    id              UUID PRIMARY KEY,
    username        VARCHAR(50) UNIQUE NOT NULL,
    email           VARCHAR(255) UNIQUE NOT NULL,
    password_hash   TEXT NOT NULL,
    storage_quota   BIGINT NOT NULL DEFAULT 107374182400, -- 100GB
    storage_used    BIGINT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Lưu trữ vật lý (Content-Addressable Storage - Chống trùng lặp bằng BLAKE3)
CREATE TABLE storage_objects (
    blake3_hash     CHAR(64) PRIMARY KEY,
    size_bytes      BIGINT NOT NULL,
    mime_type       VARCHAR(100) NOT NULL,
    storage_key     TEXT NOT NULL, -- VD: originals/a1/b2/a1b2c3...
    ref_count       INT NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Thực thể Ảnh / Video
CREATE TABLE media_items (
    id                  UUID PRIMARY KEY, -- UUIDv7
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    object_hash         CHAR(64) NOT NULL REFERENCES storage_objects(blake3_hash),
    original_filename   TEXT NOT NULL,
    title               TEXT,
    description         TEXT,
    status              media_status NOT NULL DEFAULT 'pending',

    -- Thông tin hiển thị & Instant Placeholder
    width               INT,
    height              INT,
    duration_ms         INT, -- Dành cho video
    thumbhash           BYTEA, -- ~25 bytes để render ảnh mờ tức thì trên UI

    -- Thời gian & Vị trí (Quan trọng cho Timeline & Bản đồ)
    taken_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    latitude            DOUBLE PRECISION,
    longitude           DOUBLE PRECISION,
    location_name       TEXT,

    -- Thông số nhiếp ảnh tách cột riêng để filter & hiển thị kiểu Flickr nhanh
    camera_make         VARCHAR(100),
    camera_model        VARCHAR(100),
    lens_model          VARCHAR(150),
    focal_length        REAL,       -- mm
    aperture            REAL,       -- f-number (VD: 1.8)
    shutter_speed       VARCHAR(30),-- VD: "1/250"
    iso                 INT,
    exif_raw            JSONB,      -- Toàn bộ EXIF gốc

    -- Trạng thái người dùng
    is_favorite         BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived         BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at          TIMESTAMPTZ, -- Soft delete (Thùng rác 30 ngày)
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Các phiên bản ảnh tối ưu (Thumbnails / Previews)
CREATE TABLE media_variants (
    id              UUID PRIMARY KEY,
    media_id        UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    variant_type    variant_type NOT NULL,
    storage_key     TEXT NOT NULL, -- VD: variants/thumb_sm/a1/b2/...webp
    mime_type       VARCHAR(50) NOT NULL DEFAULT 'image/webp',
    width           INT NOT NULL,
    height          INT NOT NULL,
    size_bytes      BIGINT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (media_id, variant_type)
);

```

### 2.3. Bảng Album, Thẻ (Tags) & Chia sẻ chuẩn Flickr

```sql
-- 5. Album
CREATE TABLE albums (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title           VARCHAR(200) NOT NULL,
    description     TEXT,
    cover_media_id  UUID REFERENCES media_items(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE album_items (
    album_id        UUID NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    media_id        UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    sort_order      INT NOT NULL DEFAULT 0,
    added_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (album_id, media_id)
);

-- 6. Tags (Tìm kiếm & phân loại)
CREATE TABLE tags (
    id              SERIAL PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            VARCHAR(100) NOT NULL,
    UNIQUE (user_id, name)
);

CREATE TABLE media_tags (
    media_id        UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    tag_id          INT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (media_id, tag_id)
);

-- 7. Hệ thống Chia sẻ chuẩn Flickr
CREATE TABLE share_links (
    id                      UUID PRIMARY KEY,
    user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token                   VARCHAR(32) UNIQUE NOT NULL, -- Short slug / NanoID cho URL đẹp
    target_type             share_target_type NOT NULL,
    media_id                UUID REFERENCES media_items(id) ON DELETE CASCADE,
    album_id                UUID REFERENCES albums(id) ON DELETE CASCADE,

    -- Quyền riêng tư & Bảo mật
    privacy                 share_privacy NOT NULL DEFAULT 'unlisted',
    password_hash           TEXT, -- Chỉ dùng khi privacy = 'protected'
    expires_at              TIMESTAMPTZ,

    -- Kiểm soát tải xuống & EXIF
    allow_download_original BOOLEAN NOT NULL DEFAULT FALSE,
    allow_download_resized  BOOLEAN NOT NULL DEFAULT TRUE,
    show_camera_exif        BOOLEAN NOT NULL DEFAULT TRUE,  -- Hiện khẩu độ, ISO, lens...
    strip_gps               BOOLEAN NOT NULL DEFAULT TRUE,  -- Ẩn tọa độ nhà riêng

    view_count              BIGINT NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Ràng buộc đảm bảo link trỏ đúng 1 đối tượng
    CONSTRAINT chk_share_target CHECK (
        (target_type = 'media' AND media_id IS NOT NULL AND album_id IS NULL) OR
        (target_type = 'album' AND album_id IS NOT NULL AND media_id IS NULL)
    )
);

```

### 2.4. Bảng Hàng đợi Xử lý Bất đồng bộ (Worker Queue)

```sql
-- 8. Hàng đợi xử lý ảnh ngầm (EXIF, ThumbHash, Resize)
CREATE TABLE processing_jobs (
    id              BIGSERIAL PRIMARY KEY,
    media_id        UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    job_type        VARCHAR(50) NOT NULL, -- 'extract_metadata', 'generate_variants'
    status          job_status NOT NULL DEFAULT 'queued',
    priority        SMALLINT NOT NULL DEFAULT 0,
    attempts        SMALLINT NOT NULL DEFAULT 0,
    max_attempts    SMALLINT NOT NULL DEFAULT 3,
    run_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

```

### 2.5. Chiến lược Đánh chỉ mục (Indexes)

```sql
-- Tối ưu tuyệt đối cho Timeline Keyset Pagination & Time-Bucket
CREATE INDEX idx_media_timeline
    ON media_items (user_id, taken_at DESC, id DESC)
    WHERE deleted_at IS NULL AND is_archived = FALSE;

-- Tìm kiếm nhanh theo thông số máy ảnh
CREATE INDEX idx_media_camera ON media_items (user_id, camera_model, lens_model);

-- Tìm kiếm trong EXIF JSONB
CREATE INDEX idx_media_exif_gin ON media_items USING GIN (exif_raw);

-- Truy vấn bản đồ theo vùng tọa độ
CREATE INDEX idx_media_gps ON media_items (user_id, latitude, longitude)
    WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Worker poll job cực nhanh (Partial Index chỉ chứa job đang chờ)
CREATE INDEX idx_jobs_poll ON processing_jobs (priority DESC, run_at ASC)
    WHERE status = 'queued';

```

---

## 3. Cấu trúc Rust Workspace (Cargo Monorepo)

Sử dụng Cargo Workspace để chia nhỏ hệ thống thành các crate độc lập. Cách tổ chức này giúp tăng tốc độ biên dịch (incremental build), tách biệt logic nghiệp vụ khỏi framework HTTP và cho phép triển khai `api` và `worker` thành 2 binary riêng biệt (hoặc scale ngang worker trên nhiều máy).

### 3.1. Cây thư mục dự án

```text
mephotos/
├── Cargo.toml                  # Workspace manifest & quản lý version tập trung
├── Cargo.lock
├── .env.example
├── migrations/                 # SQLx migration files (0001_init.sql, ...)
├── crates/
│   ├── core/                   # Domain models, Config, Error types dùng chung
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs
│   │       ├── config.rs       # Parse biến môi trường (envy/config)
│   │       ├── error.rs        # AppError chuẩn hóa (thiserror)
│   │       └── models.rs       # Structs: MediaItem, ShareLink, Variant...
│   │
│   ├── storage/                # Trừu tượng hóa lưu trữ (Local CAS & S3/R2)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs          # Trait StorageBackend (Async Streaming)
│   │       ├── local.rs        # Local disk CAS (sharding thư mục + BLAKE3)
│   │       └── s3.rs           # S3-compatible (MinIO / Cloudflare R2)
│   │
│   ├── db/                     # Tầng truy vấn SQLx (Repositories)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs          # PgPool init & migrations
│   │       ├── media_repo.rs   # Timeline, Keyset pagination, Dedup
│   │       ├── share_repo.rs   # Flickr share links & permissions
│   │       └── job_repo.rs     # Enqueue & Claim job (SKIP LOCKED)
│   │
│   ├── media/                  # Pipeline xử lý ảnh (CPU-bound)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs
│   │       ├── exif.rs         # Đọc EXIF, GPS, Strip GPS khi share
│   │       ├── resize.rs       # Tạo WebP/AVIF qua libvips / fast_image_resize
│   │       └── thumbhash.rs    # Sinh chuỗi ThumbHash
│   │
│   ├── api/                    # Binary 1: HTTP Server (Axum)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── main.rs         # Entrypoint, Tokio runtime, Tracing
│   │       ├── state.rs        # AppState (DbPool, Storage, Config)
│   │       ├── routes/
│   │       │   ├── mod.rs
│   │       │   ├── upload.rs   # Check-hash, Streaming upload
│   │       │   ├── media.rs    # Timeline, Time-buckets, X-Accel-Redirect
│   │       │   └── share.rs    # Public Flickr gallery, OpenGraph, Embed
│   │       └── middleware/     # Auth JWT, Rate limit, CORS
│   │
│   └── worker/                 # Binary 2: Background Processor
│       ├── Cargo.toml
│       └── src/
│           ├── main.rs         # Poll loop & Tokio Semaphore giới hạn CPU
│           └── processor.rs    # Điều phối tải file -> EXIF -> Resize -> Lưu DB

```

### 3.2. Phân định trách nhiệm giữa các Crate

| Crate | Loại | Trách nhiệm chính | Phụ thuộc nội bộ |
| --- | --- | --- | --- |
| `mephotos-core` | `lib` | Chứa struct domain, enum, cấu hình hệ thống, kiểu lỗi chung. Không chứa logic I/O. | Không |
| `mephotos-storage` | `lib` | Đọc/ghi file dạng stream (`Bytes`), tính hash `BLAKE3` on-the-fly, tạo path sharding. | `mephotos-core` |
| `mephotos-db` | `lib` | Toàn bộ câu lệnh SQLx (checked at compile-time), transaction, job queue. | `mephotos-core` |
| `mephotos-media` | `lib` | Giải mã ảnh, xoay ảnh theo EXIF orientation, nén WebP, tạo ThumbHash. | `mephotos-core` |
| `mephotos-api` | `bin` | Tiếp nhận HTTP request, xác thực, streaming upload/download, trả header Nginx. | `core`, `storage`, `db` |
| `mephotos-worker` | `bin` | Chạy ngầm nhận job từ `mephotos-db`, dùng `mephotos-media` xử lý và ghi kết quả vào `mephotos-storage`. | `core`, `storage`, `db`, `media` |

### 3.3. Cấu hình Root `Cargo.toml`

```toml
[workspace]
resolver = "2"
members = [
    "crates/core",
    "crates/storage",
    "crates/db",
    "crates/media",
    "crates/api",
    "crates/worker",
]

[workspace.package]
edition = "2024"
version = "0.1.0"
authors = ["Your Name"]

[workspace.dependencies]
# Async runtime & HTTP
tokio = { version = "1", features = ["full"] }
axum = { version = "0.8", features = ["multipart", "macros"] }
tower = "0.5"
tower-http = { version = "0.6", features = ["cors", "trace", "compression-gzip"] }
futures-util = "0.3"
bytes = "1"

# Database & Serialization
sqlx = { version = "0.8", features = ["runtime-tokio", "tls-rustls", "postgres", "uuid", "chrono", "json"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
uuid = { version = "1", features = ["v7", "serde"] }
chrono = { version = "0.4", features = ["serde"] }

# Hashing & Image Processing
blake3 = "1"
kamadak-exif = "0.6"
thumbhash = "0.1"
# Chọn 1 trong 2 tùy môi trường build:
# libvips = "1.7" # Nhanh nhất, cần cài libvips-dev trên OS
fast_image_resize = { version = "5", features = ["image"] }
image = "0.25"
webp = "0.3"

# Observability & Error Handling
thiserror = "2"
anyhow = "1"
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter"] }
async-trait = "0.1"

# Internal crates
mephotos-core = { path = "crates/core" }
mephotos-storage = { path = "crates/storage" }
mephotos-db = { path = "crates/db" }
mephotos-media = { path = "crates/media" }

```

---

## 4. Thiết kế Interface cốt lõi (`mephotos-storage`)

Để đảm bảo upload file lớn (RAW/Video) không tốn RAM và có thể chuyển đổi linh hoạt giữa lưu ổ cứng cục bộ (Local CAS) và S3/Cloudflare R2, crate `mephotos-storage` định nghĩa trait dựa trên `Stream`:

```rust
use async_trait::async_trait;
use bytes::Bytes;
use futures_util::stream::BoxStream;
use mephotos_core::error::AppError;

pub struct StoredObject {
    pub blake3_hash: String,
    pub storage_key: String,
    pub size_bytes: u64,
}

pub type ByteStream = BoxStream<'static, Result<Bytes, std::io::Error>>;

#[async_trait]
pub trait StorageBackend: Send + Sync {
    /// Ghi stream dữ liệu xuống storage đồng thời tính BLAKE3 on-the-fly.
    /// Lưu vào file tạm trước, tính xong hash mới atomic rename sang đường dẫn CAS.
    async fn put_stream_cas(&self, stream: ByteStream) -> Result<StoredObject, AppError>;

    /// Ghi file đã có sẵn key (dùng cho thumbnail/preview do worker sinh ra)
    async fn put_bytes(&self, key: &str, data: Bytes) -> Result<(), AppError>;

    /// Đọc file dạng stream (dùng cho worker hoặc fallback download)
    async fn get_stream(&self, key: &str) -> Result<ByteStream, AppError>;

    /// Kiểm tra tồn tại
    async fn exists(&self, key: &str) -> Result<bool, AppError>;

    /// Xóa file khi ref_count == 0
    async fn delete(&self, key: &str) -> Result<(), AppError>;

    /// Trả về đường dẫn nội bộ cho Nginx X-Accel-Redirect (Local)
    /// hoặc Presigned URL (S3/R2) để offload băng thông khỏi Rust API.
    async fn resolve_download_target(&self, key: &str) -> Result<DownloadTarget, AppError>;
}

pub enum DownloadTarget {
    NginxAccelPath(String), // VD: "/internal-storage/originals/a1/b2/a1b2..."
    PresignedUrl(String),   // VD: "https://r2.example.com/..."
}

```

### Quy ước Sharding thư mục cho Local Storage

Tránh lưu hàng trăm nghìn file vào cùng một thư mục (gây chậm hệ thống tệp ext4/NTFS). Dùng 4 ký tự đầu của mã `BLAKE3` để chia 2 cấp thư mục (65.536 thư mục con):

```text
/data/storage/
├── tmp/                                    # File đang upload dở
├── originals/
│   └── a1/b2/a1b2c3d4e5f6...               # File gốc (không cần đuôi mở rộng)
└── variants/
    ├── thumb_sm/a1/b2/a1b2c3d4e5f6...webp  # 300px WebP
    └── preview/a1/b2/a1b2c3d4e5f6...webp   # 1920px WebP

```

---

## 5. Luồng tương tác giữa các thành phần khi Upload

Khi dựng API Upload ở bước tiếp theo, dữ liệu sẽ đi qua đúng 4 bước khép kín:

1. **Pre-check (`POST /api/v1/uploads/check`):** Client gửi danh sách `blake3_hash`. `mephotos-api` gọi `mephotos-db` kiểm tra bảng `storage_objects`. Những ảnh đã có chỉ cần tăng `ref_count` và tạo bản ghi `media_items` ngay lập tức.
2. **Streaming Upload (`POST /api/v1/uploads`):** `mephotos-api` nhận `BodyStream`, đẩy thẳng vào `storage.put_stream_cas(stream)`. Quá trình ghi ổ cứng và tính hash diễn ra song song trong 1 lượt đọc (single-pass).
3. **Commit & Enqueue:** `mephotos-api` mở 1 transaction trong `mephotos-db`:
* `INSERT INTO storage_objects ... ON CONFLICT DO UPDATE SET ref_count = ref_count + 1`
* `INSERT INTO media_items (status = 'pending', ...)`
* `INSERT INTO processing_jobs (job_type = 'process_media', status = 'queued')`
* Trả về HTTP `202 Accepted` kèm `media_id`.


4. **Background Processing (`mephotos-worker`):** Worker dùng `SELECT ... FOR UPDATE SKIP LOCKED` lấy job, đọc ảnh gốc từ `mephotos-storage`, dùng `tokio::task::spawn_blocking` chạy `mephotos-media` (trích xuất EXIF, sinh `ThumbHash`, nén `thumb_sm` & `preview`), lưu variants vào `mephotos-storage`, cuối cùng cập nhật `media_items.status = 'ready'`.