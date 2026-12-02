# mephotos

[![CI](https://github.com/loctrantv/mephotos/actions/workflows/ci.yml/badge.svg)](https://github.com/loctrantv/mephotos/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Thư viện ảnh cá nhân **tự host** (self-hosted): tốc độ duyệt ảnh như Google Photos, chia sẻ linh hoạt như Flickr. Backend viết hoàn toàn bằng **Rust**, frontend **React + Vite**, AI chạy cục bộ bằng **ONNX Runtime** (không gửi ảnh ra dịch vụ bên ngoài).

## Tính năng

- **Upload & chống trùng lặp**: lưu file theo mã băm BLAKE3 (Content-Addressable Storage), ảnh trùng không tốn thêm dung lượng.
- **Dòng thời gian nhanh**: keyset pagination, ThumbHash làm ảnh mờ tạm, lưới ảnh justified, thanh cuộn theo thời gian.
- **Album, thẻ (tags), tìm kiếm**.
- **AI cục bộ**:
  - Tìm ảnh bằng câu mô tả (CLIP đa ngôn ngữ, hỗ trợ tiếng Việt).
  - Nhận diện & gom nhóm khuôn mặt (People).
  - Reverse geocoding offline, xem ảnh trên bản đồ (Places).
- **Chia sẻ**: link công khai / unlisted / có mật khẩu cho ảnh hoặc album.
- **Nhập từ Google Photos**: Google Takeout (`.zip`) và Google Photos Picker.
- **Video**: xử lý bằng FFmpeg.
- **Lưu trữ**: đĩa cục bộ hoặc S3-compatible (MinIO, Cloudflare R2).
- **PWA**, giao diện tối ưu cho cả máy tính và điện thoại.

## Kiến trúc

```
 Trình duyệt ──► Frontend tĩnh (Cloudflare Workers/Pages)
      │
      └──► Nginx (Ubuntu) ──► mephotos (Rust: API + Worker + ONNX ML + FFmpeg) ──► PostgreSQL 16 + pgvector
                 │                                   │
                 └── X-Accel-Redirect ◄── data/storage (ảnh gốc & ảnh thu nhỏ)
```

Chỉ cần **2 container**: `postgres` và `mephotos`. Hàng đợi xử lý dùng chính PostgreSQL (`SELECT ... FOR UPDATE SKIP LOCKED`), không cần Redis.

## Công nghệ

| Phần | Công nghệ |
| --- | --- |
| Backend | Rust 2024, Axum, Tokio, SQLx |
| Cơ sở dữ liệu | PostgreSQL 16 + pgvector |
| Xử lý ảnh | `image`, `fast_image_resize`, WebP, EXIF, ThumbHash |
| AI / ML | ONNX Runtime (`ort`), HF Tokenizers, `reverse_geocoder` |
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS 4, Leaflet |
| Triển khai | Docker Compose, Nginx, Cloudflare Workers/Pages |

## Cấu trúc thư mục

```
crates/
  core/      Model, cấu hình, kiểu lỗi dùng chung
  storage/   Lưu trữ local (CAS) và S3
  db/        Truy vấn SQLx, job queue
  media/     EXIF, resize, ThumbHash
  ml/        CLIP, khuôn mặt, geocoding (ONNX)
  worker/    Xử lý nền: ảnh, video, import Google Photos
  api/       HTTP server (binary mephotos-api, có thể nhúng worker)
migrations/      SQL migrations (chạy tự động khi server khởi động)
frontend/        Ứng dụng web React
deploy/nginx/    Cấu hình Nginx mẫu
docs/            Tài liệu thiết kế & triển khai
.github/         CI, mẫu issue / pull request
```

## Chạy nhanh với Docker

Yêu cầu: Docker và Docker Compose.

```bash
git clone https://github.com/loctrantv/mephotos.git
cd mephotos
cp .env.example .env        # đổi POSTGRES_PASSWORD và các đường dẫn dữ liệu
docker compose up -d --build
curl -s http://127.0.0.1:3000/api/v1/health
```

Lần chạy đầu, server tự tải model AI từ Hugging Face vào `data/ml_cache` (tắt AI bằng `ML_ENABLED=false`).

Chạy frontend:

```bash
cd frontend
npm install
npm run dev                 # http://localhost:5173, tự proxy /api sang :3000
```

Mở trình duyệt và làm theo **Setup Wizard** để tạo tài khoản quản trị.

## Phát triển

```bash
# Backend (cần PostgreSQL có pgvector, cấu hình qua các biến POSTGRES_* trong .env)
cargo run --bin mephotos-api

# Chạy test tích hợp với Postgres tạm trong Docker
docker compose -f docker-compose.dev.yml run --rm rust-dev cargo test
```

## Cấu hình

Toàn bộ biến môi trường được mô tả trong [.env.example](.env.example). Các biến hay dùng:

| Biến | Ý nghĩa |
| --- | --- |
| `POSTGRES_HOST`, `POSTGRES_PORT` | Địa chỉ và cổng PostgreSQL (mặc định container `postgres`, cổng `5432`) |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Tài khoản và tên database |
| `HOST_STORAGE_DIR` | Thư mục lưu ảnh trên máy chủ |
| `ML_ENABLED`, `ML_THREADS` | Bật/tắt AI và số luồng dùng cho AI |
| `WORKER_CONCURRENCY` | Số job xử lý song song |
| `MAX_UPLOAD_BYTES` | Dung lượng tối đa mỗi file upload |
| `JWT_SECRET` | Để trống thì server tự sinh khi khởi động lần đầu |

Frontend dùng `VITE_API_BASE_URL` (xem [frontend/.env.example](frontend/.env.example)).

## Triển khai production

Xem hướng dẫn chi tiết (Ubuntu + Nginx + Cloudflare): [docs/DEPLOY_UBUNTU.md](docs/DEPLOY_UBUNTU.md).

## Tài liệu

- [docs/DESIGN.md](docs/DESIGN.md): thiết kế database schema và Rust workspace.
- [docs/DEPLOY_UBUNTU.md](docs/DEPLOY_UBUNTU.md): triển khai production.
- [CONTRIBUTING.md](CONTRIBUTING.md): hướng dẫn đóng góp.
- [SECURITY.md](SECURITY.md): báo lỗ hổng bảo mật.

## Giấy phép

Mã nguồn phát hành theo [giấy phép MIT](LICENSE): bạn được tự do sử dụng, sửa đổi, phân phối, kể cả cho mục đích thương mại.

**Lưu ý về model AI:** các model không nằm trong repo mà được tải về khi chạy, từ bản ONNX do dự án [Immich](https://github.com/immich-app/immich) công bố trên Hugging Face, và có giấy phép riêng. Model khuôn mặt `buffalo_s` của [InsightFace](https://github.com/deepinsight/insightface) chỉ cho phép dùng phi thương mại. Nếu dùng cho mục đích thương mại, hãy tắt AI (`ML_ENABLED=false`) hoặc thay bằng model phù hợp.
