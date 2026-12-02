# syntax=docker/dockerfile:1.7
# Unified pure-Rust backend Dockerfile (API + Background Worker + Native ONNX ML + FFmpeg)
# Frontend is deployed separately on Cloudflare Pages.

# Stage 1: Build unified Rust server binary (Trixie provides GCC 14 libstdc++ matching ort-sys prebuilt static binary)
FROM rust:1-trixie AS rust-builder
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config \
    libssl-dev \
    clang \
    cmake \
    && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock* ./
COPY migrations ./migrations
COPY crates ./crates

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release --bin mephotos-api && \
    cp /app/target/release/mephotos-api /usr/local/bin/mephotos-api && \
    mkdir -p /opt/ort-libs && \
    find /app/target/release -maxdepth 2 -name "libonnxruntime*.so*" -exec cp -P {} /opt/ort-libs/ \;

# Stage 2: Minimal runtime (pure Rust + FFmpeg + ONNX Runtime)
FROM debian:trixie-slim AS server
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    ffmpeg \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=rust-builder /usr/local/bin/mephotos-api /usr/local/bin/mephotos-api
COPY --from=rust-builder /opt/ort-libs/ /usr/local/lib/
RUN ldconfig

EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/mephotos-api"]
