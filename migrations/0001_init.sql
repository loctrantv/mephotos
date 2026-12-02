-- mephotos initial schema (PostgreSQL 16+)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
-- Optional: enable PostGIS for spatial map queries
-- CREATE EXTENSION IF NOT EXISTS "postgis";

CREATE TYPE media_status AS ENUM ('pending', 'processing', 'ready', 'failed');
CREATE TYPE variant_type AS ENUM ('thumb_sm', 'preview', 'large');
CREATE TYPE share_target_type AS ENUM ('media', 'album');
CREATE TYPE share_privacy AS ENUM ('public', 'unlisted', 'protected');
CREATE TYPE job_status AS ENUM ('queued', 'running', 'completed', 'failed');

-- 0. Singleton application settings & First-Run Setup Wizard state
CREATE TABLE app_settings (
    id                      SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    is_initialized          BOOLEAN NOT NULL DEFAULT FALSE,
    site_name               VARCHAR(120) NOT NULL DEFAULT 'mephotos',
    public_base_url         TEXT,
    allow_registration      BOOLEAN NOT NULL DEFAULT FALSE,
    default_quota_bytes     BIGINT NOT NULL DEFAULT 107374182400, -- 100GB
    default_strip_gps       BOOLEAN NOT NULL DEFAULT TRUE,
    jwt_secret              TEXT NOT NULL,
    initialized_at          TIMESTAMPTZ,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Users
CREATE TABLE users (
    id              UUID PRIMARY KEY,
    username        VARCHAR(50) UNIQUE NOT NULL,
    email           VARCHAR(255) UNIQUE NOT NULL,
    password_hash   TEXT NOT NULL,
    role            VARCHAR(20) NOT NULL DEFAULT 'user', -- 'admin' | 'user'
    storage_quota   BIGINT NOT NULL DEFAULT 107374182400, -- 100GB
    storage_used    BIGINT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Content-Addressable Storage (BLAKE3 deduplication)
CREATE TABLE storage_objects (
    blake3_hash     CHAR(64) PRIMARY KEY,
    size_bytes      BIGINT NOT NULL,
    mime_type       VARCHAR(100) NOT NULL,
    storage_key     TEXT NOT NULL, -- e.g. originals/a1/b2/a1b2c3...
    ref_count       INT NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Media items (Photo / Video)
CREATE TABLE media_items (
    id                  UUID PRIMARY KEY, -- UUIDv7
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    object_hash         CHAR(64) NOT NULL REFERENCES storage_objects(blake3_hash),
    original_filename   TEXT NOT NULL,
    title               TEXT,
    description         TEXT,
    status              media_status NOT NULL DEFAULT 'pending',

    -- Display & Instant Placeholder
    width               INT,
    height              INT,
    duration_ms         INT,
    thumbhash           BYTEA, -- ~25 bytes for instant UI blur placeholder

    -- Timeline & Geolocation
    taken_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    latitude            DOUBLE PRECISION,
    longitude           DOUBLE PRECISION,
    location_name       TEXT,

    -- Photography EXIF columns for fast Flickr-style filtering & display
    camera_make         VARCHAR(100),
    camera_model        VARCHAR(100),
    lens_model          VARCHAR(150),
    focal_length        REAL,
    aperture            REAL,
    shutter_speed       VARCHAR(30),
    iso                 INT,
    exif_raw            JSONB,

    -- User flags
    is_favorite         BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived         BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Optimized media variants (Thumbnails / Previews)
CREATE TABLE media_variants (
    id              UUID PRIMARY KEY,
    media_id        UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    variant_type    variant_type NOT NULL,
    storage_key     TEXT NOT NULL, -- e.g. variants/thumb_sm/a1/b2/...webp
    mime_type       VARCHAR(50) NOT NULL DEFAULT 'image/webp',
    width           INT NOT NULL,
    height          INT NOT NULL,
    size_bytes      BIGINT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (media_id, variant_type)
);

-- 5. Albums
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

-- 6. Tags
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

-- 7. Flickr-style Share Links
CREATE TABLE share_links (
    id                      UUID PRIMARY KEY,
    user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token                   VARCHAR(32) UNIQUE NOT NULL,
    target_type             share_target_type NOT NULL,
    media_id                UUID REFERENCES media_items(id) ON DELETE CASCADE,
    album_id                UUID REFERENCES albums(id) ON DELETE CASCADE,

    privacy                 share_privacy NOT NULL DEFAULT 'unlisted',
    password_hash           TEXT,
    expires_at              TIMESTAMPTZ,

    allow_download_original BOOLEAN NOT NULL DEFAULT FALSE,
    allow_download_resized  BOOLEAN NOT NULL DEFAULT TRUE,
    show_camera_exif        BOOLEAN NOT NULL DEFAULT TRUE,
    strip_gps               BOOLEAN NOT NULL DEFAULT TRUE,

    view_count              BIGINT NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_share_target CHECK (
        (target_type = 'media' AND media_id IS NOT NULL AND album_id IS NULL) OR
        (target_type = 'album' AND album_id IS NOT NULL AND media_id IS NULL)
    )
);

-- 8. Internal Postgres Job Queue (SELECT ... FOR UPDATE SKIP LOCKED)
CREATE TABLE processing_jobs (
    id              BIGSERIAL PRIMARY KEY,
    media_id        UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    job_type        VARCHAR(50) NOT NULL, -- 'process_media'
    status          job_status NOT NULL DEFAULT 'queued',
    priority        SMALLINT NOT NULL DEFAULT 0,
    attempts        SMALLINT NOT NULL DEFAULT 0,
    max_attempts    SMALLINT NOT NULL DEFAULT 3,
    run_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_at       TIMESTAMPTZ,
    last_error      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_media_timeline
    ON media_items (user_id, taken_at DESC, id DESC)
    WHERE deleted_at IS NULL AND is_archived = FALSE;

CREATE INDEX idx_media_camera ON media_items (user_id, camera_model, lens_model);

CREATE INDEX idx_media_exif_gin ON media_items USING GIN (exif_raw);

CREATE INDEX idx_media_gps ON media_items (user_id, latitude, longitude)
    WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE INDEX idx_jobs_poll ON processing_jobs (priority DESC, run_at ASC)
    WHERE status = 'queued';
