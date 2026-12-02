# Hướng dẫn Triển khai mephotos (Thuần Rust — 2 Container + Cloudflare Pages)

- **Backend trên Ubuntu Server (Docker Compose — 2 container):**
  - `postgres`: PostgreSQL 16 + `pgvector`
  - `mephotos`: 1 tiến trình Rust hợp nhất (**HTTP API + Background Worker + AI/ML ONNX Runtime + FFmpeg**), lắng nghe tại `127.0.0.1:<API_PORT>` (mặc định 3000).
- **Frontend trên Cloudflare Pages (`frontend/`):** Build tĩnh Vite, gọi API về máy chủ Ubuntu qua `VITE_API_BASE_URL`.

---

## Phần A: Backend trên Ubuntu Server

### 1. Cấu hình `.env`

```bash
cd /opt/mephotos
cp .env.example .env
nano .env
```

Các biến chính:
- `API_BIND_IP=127.0.0.1`, `API_PORT=3000` *(đổi cổng thì sửa cả `proxy_pass` trong Nginx)*
- `HOST_STORAGE_DIR=/opt/mephotos/data/storage` *(không đặt trong `/root/` để `www-data` đọc được)*
- `HOST_PGDATA_DIR=/opt/mephotos/data/pgdata`
- `HOST_ML_CACHE_DIR=/opt/mephotos/data/ml_cache`
- `HOST_IMPORT_DIR=/opt/mephotos/data/import` *(chép file `.zip` Google Takeout vào đây để nhập trực tiếp từ đĩa)*
- `POSTGRES_PASSWORD=...` *(được dùng ký tự đặc biệt)*; `POSTGRES_PORT` nếu muốn đổi cổng Postgres; `POSTGRES_HOST` nếu dùng Postgres bên ngoài thay cho container đi kèm
- `ML_THREADS=2`, `WORKER_CONCURRENCY=2`

### 2. Khởi chạy Docker

```bash
mkdir -p data/import
docker compose up -d --build
curl -s http://127.0.0.1:3000/api/v1/health
```

### 3. Cấu hình Reverse Proxy (Nginx)

Xem file mẫu [deploy/nginx/nginx.conf](../deploy/nginx/nginx.conf) (đổi `server_name` và đường dẫn `alias` khớp `HOST_STORAGE_DIR`):

```nginx
client_max_body_size 1024m;
proxy_request_buffering off;

location /internal-storage/ {
    internal;
    alias /opt/mephotos/data/storage/;
    add_header Cache-Control "private, max-age=31536000, immutable";
    sendfile on;
    tcp_nopush on;
}

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

---

## Phần B: Frontend trên Cloudflare Workers & Pages

Dự án đã có sẵn file [frontend/wrangler.jsonc](../frontend/wrangler.jsonc) chuẩn **Cloudflare Workers Static Assets** (`assets.directory = "./dist"`, `not_found_handling = "single-page-application"`).

- **Cách 1 — Cloudflare Workers (Khuyên dùng, dùng `wrangler.jsonc`):**
  - **Root directory:** `frontend`
  - **Build command:** `npm run build`
  - **Deploy command:** `npx wrangler deploy`
  - **Build variables:**
    - `VITE_API_BASE_URL` = `https://api-photos.yourdomain.com` *(không có dấu `/` cuối)*
    - `NODE_VERSION` = `22`
- **Cách 2 — Cloudflare Pages (cũ, vẫn hỗ trợ nhờ `public/_redirects`):**
  - **Root directory:** `frontend`, **Build command:** `npm run build`, **Build output directory:** `dist`, cùng biến `VITE_API_BASE_URL`.

Mở domain Cloudflare để hoàn tất **Setup Wizard** (điền Domain công khai là domain frontend của bạn).

---

## Vận hành & Sao lưu

- **Xem log:** `docker compose logs -f mephotos`
- **Cập nhật:** `git pull && docker compose up -d --build`
- **Sao lưu DB:** `docker compose exec -T postgres pg_dump -U mephotos mephotos > backup_$(date +%F).sql`
