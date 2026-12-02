-- mephotos: Google Photos Import & Sync (Google Takeout + Google Photos Picker API)

CREATE TABLE google_oauth_config (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    client_id TEXT NOT NULL DEFAULT '',
    client_secret TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO google_oauth_config (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE google_oauth_tokens (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    google_email TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    scope TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE import_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL, -- 'takeout_zip' | 'takeout_folder' | 'google_picker'
    status TEXT NOT NULL DEFAULT 'queued', -- 'queued' | 'running' | 'completed' | 'failed'
    label TEXT NOT NULL DEFAULT '',
    source_path TEXT,
    picker_session_id TEXT,
    create_albums BOOLEAN NOT NULL DEFAULT TRUE,
    preserve_favorites BOOLEAN NOT NULL DEFAULT TRUE,
    total_files INT NOT NULL DEFAULT 0,
    processed_files INT NOT NULL DEFAULT 0,
    imported_count INT NOT NULL DEFAULT 0,
    skipped_duplicate_count INT NOT NULL DEFAULT 0,
    failed_count INT NOT NULL DEFAULT 0,
    albums_created INT NOT NULL DEFAULT 0,
    current_item TEXT,
    error_message TEXT,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_import_sessions_user_created
    ON import_sessions (user_id, created_at DESC);

CREATE INDEX idx_import_sessions_status
    ON import_sessions (status, created_at ASC);
