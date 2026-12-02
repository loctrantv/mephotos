use mephotos_core::models::{MediaStatus, TimelineCursor};
use mephotos_db::{job_repo, media_repo, settings_repo};

#[tokio::test]
async fn db_setup_upload_dedup_timeline_and_skip_locked() {
    if std::env::var("POSTGRES_HOST").is_err() {
        eprintln!("Skipping DB integration test: POSTGRES_HOST not set");
        return;
    }
    let database_url = mephotos_core::config::database_url_from_env().expect("database url");

    let pool = mephotos_db::create_pool(&database_url).await.expect("connect");
    mephotos_db::run_migrations(&pool).await.expect("migrations");

    // Reset tables for deterministic test run
    sqlx::query(
        "TRUNCATE processing_jobs, share_links, media_tags, tags, album_items, albums, media_variants, media_items, storage_objects, users, app_settings RESTART IDENTITY CASCADE",
    )
    .execute(&pool)
    .await
    .expect("truncate");

    let settings = settings_repo::ensure_default_settings(&pool, None)
        .await
        .expect("default settings");
    assert!(!settings.is_initialized);
    assert_eq!(settings.jwt_secret.len(), 128);

    // 1. Initialize once
    let (inited, admin) = settings_repo::initialize_system_tx(
        &pool,
        settings_repo::InitSystemInput {
            admin_username: "admin".to_string(),
            admin_email: "admin@example.com".to_string(),
            admin_password_hash: "fakehash".to_string(),
            site_name: "My Family Photos".to_string(),
            public_base_url: Some("https://photos.local".to_string()),
            allow_registration: false,
            default_quota_bytes: 1024 * 1024 * 100,
            default_strip_gps: true,
        },
    )
    .await
    .expect("init system");
    assert!(inited.is_initialized);
    assert_eq!(admin.role, "admin");

    // Second init must fail with Forbidden
    let second_init = settings_repo::initialize_system_tx(
        &pool,
        settings_repo::InitSystemInput {
            admin_username: "hacker".to_string(),
            admin_email: "hacker@example.com".to_string(),
            admin_password_hash: "fakehash".to_string(),
            site_name: "Hijacked".to_string(),
            public_base_url: None,
            allow_registration: true,
            default_quota_bytes: 1024,
            default_strip_gps: false,
        },
    )
    .await;
    assert!(second_init.is_err());

    // 2. Commit upload + dedup
    let hash1 = "a".repeat(64);
    let media1 = media_repo::commit_upload_tx(
        &pool,
        media_repo::CommitUploadInput {
            user_id: admin.id,
            blake3_hash: hash1.clone(),
            size_bytes: 5000,
            mime_type: "image/jpeg".to_string(),
            storage_key: format!("originals/aa/aa/{hash1}"),
            original_filename: "IMG_001.jpg".to_string(),
            title: Some("First photo".to_string()),
            taken_at: None,
        },
    )
    .await
    .expect("commit upload 1");
    assert_eq!(media1.status, MediaStatus::Pending);

    // Dedup check & commit
    let existing = media_repo::check_existing_hashes(&pool, &[hash1.clone()])
        .await
        .expect("check hashes");
    assert_eq!(existing.len(), 1);
    assert_eq!(existing[0].ref_count, 1);

    let media2 = media_repo::commit_dedup_tx(&pool, admin.id, &hash1, "IMG_001_copy.jpg", None)
        .await
        .expect("commit dedup")
        .expect("dedup existed");
    assert_ne!(media1.id, media2.id);

    let obj = media_repo::get_storage_object(&pool, &hash1)
        .await
        .expect("get obj");
    assert_eq!(obj.ref_count, 2);

    // 3. Keyset pagination
    let (page1, cursor1) = media_repo::get_timeline(
        &pool,
        admin.id,
        media_repo::TimelineFilter {
            limit: 1,
            ..Default::default()
        },
    )
    .await
    .expect("page 1");
    assert_eq!(page1.len(), 1);
    let cursor1_str = cursor1.expect("has next cursor");
    let decoded = TimelineCursor::decode(&cursor1_str).expect("decode cursor");

    let (page2, cursor2) = media_repo::get_timeline(
        &pool,
        admin.id,
        media_repo::TimelineFilter {
            cursor: Some(decoded),
            limit: 1,
            ..Default::default()
        },
    )
    .await
    .expect("page 2");
    assert_eq!(page2.len(), 1);
    assert_ne!(page1[0].id, page2[0].id);
    assert!(cursor2.is_none());

    // 4. SKIP LOCKED job claiming
    let job1 = job_repo::claim_next_job(&pool)
        .await
        .expect("claim 1")
        .expect("job 1");
    let job2 = job_repo::claim_next_job(&pool)
        .await
        .expect("claim 2")
        .expect("job 2");
    let job3 = job_repo::claim_next_job(&pool).await.expect("claim 3");
    assert_ne!(job1.id, job2.id);
    assert!(job3.is_none());

    job_repo::complete_job(&pool, job1.id)
        .await
        .expect("complete 1");
    job_repo::complete_job(&pool, job2.id)
        .await
        .expect("complete 2");

    // 5. Purge dedup item should NOT orphan object until ref_count == 0
    let purge1 = media_repo::purge_media_tx(&pool, admin.id, media1.id)
        .await
        .expect("purge 1");
    assert!(purge1.orphaned_storage_keys.is_empty());

    let purge2 = media_repo::purge_media_tx(&pool, admin.id, media2.id)
        .await
        .expect("purge 2");
    assert_eq!(purge2.orphaned_storage_keys.len(), 1);
}
