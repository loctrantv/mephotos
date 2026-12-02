# Đóng góp cho mephotos

Cảm ơn bạn đã quan tâm! Mọi đóng góp (báo lỗi, ý tưởng, code, tài liệu) đều được hoan nghênh.

## Quy trình

1. Fork repo và tạo nhánh mới từ `master`.
2. Thực hiện thay đổi, giữ mỗi pull request tập trung vào một việc.
3. Đảm bảo backend và frontend build được, test chạy qua (xem bên dưới).
4. Mở pull request và mô tả rõ thay đổi.

## Môi trường phát triển

- Rust stable (edition 2024), Node.js 22, Docker.
- PostgreSQL 16 có extension `pgvector`.

```bash
# Backend
cp .env.example .env
cargo run --bin mephotos-api

# Test (Postgres tạm trong Docker)
docker compose -f docker-compose.dev.yml run --rm rust-dev cargo test --workspace

# Frontend
cd frontend && npm install && npm run dev
```

## Quy ước

- Định dạng code Rust bằng `cargo fmt`, kiểm tra bằng `cargo clippy`.
- Thay đổi database: thêm file mới trong `migrations/` (`000N_ten_ngan.sql`), không sửa migration đã phát hành.
- Commit message ngắn gọn, mô tả việc đã làm.

Bằng việc gửi đóng góp, bạn đồng ý phát hành nó theo [giấy phép MIT](LICENSE) của dự án.
