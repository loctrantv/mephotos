-- Phase 2: AI Face Recognition, Semantic Content Search (CLIP + pgvector), and Location/Places
CREATE EXTENSION IF NOT EXISTS vector;

-- Add structured location columns for fast location filtering & grouping
ALTER TABLE media_items
    ADD COLUMN IF NOT EXISTS country VARCHAR(100),
    ADD COLUMN IF NOT EXISTS state   VARCHAR(100),
    ADD COLUMN IF NOT EXISTS city    VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_media_location
    ON media_items (user_id, country, city)
    WHERE deleted_at IS NULL AND (city IS NOT NULL OR country IS NOT NULL);

-- Recognized People clusters
CREATE TABLE IF NOT EXISTS people (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            VARCHAR(120),
    cover_face_id   UUID,
    is_hidden       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_people_user ON people (user_id, is_hidden);

-- Individual detected faces per media item (InsightFace 512-dim ArcFace vector)
CREATE TABLE IF NOT EXISTS media_faces (
    id                  UUID PRIMARY KEY,
    media_id            UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    person_id           UUID REFERENCES people(id) ON DELETE SET NULL,
    bbox_x              REAL NOT NULL,
    bbox_y              REAL NOT NULL,
    bbox_w              REAL NOT NULL,
    bbox_h              REAL NOT NULL,
    confidence          REAL NOT NULL,
    crop_storage_key    TEXT NOT NULL, -- variants/faces/{face_id}.webp
    embedding           vector(512) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_faces_media ON media_faces (media_id);
CREATE INDEX IF NOT EXISTS idx_media_faces_person ON media_faces (user_id, person_id);
CREATE INDEX IF NOT EXISTS idx_media_faces_hnsw
    ON media_faces USING hnsw (embedding vector_cosine_ops);

-- Semantic image embeddings (Multilingual CLIP 512-dim vector)
CREATE TABLE IF NOT EXISTS media_embeddings (
    media_id        UUID PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
    model_name      VARCHAR(100) NOT NULL,
    embedding       vector(512) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_embeddings_hnsw
    ON media_embeddings USING hnsw (embedding vector_cosine_ops);
