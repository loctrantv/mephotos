export interface StorageHealth {
  writable: boolean;
  backend: string;
  path: string;
  error?: string | null;
}

export interface SetupStatus {
  initialized: boolean;
  site_name: string;
  public_base_url?: string | null;
  allow_registration: boolean;
  default_quota_gb: number;
  default_strip_gps: boolean;
  db_ok: boolean;
  storage: StorageHealth;
  version: string;
}

export interface AppSettings {
  id: number;
  is_initialized: boolean;
  site_name: string;
  public_base_url?: string | null;
  allow_registration: boolean;
  default_quota_bytes: number;
  default_strip_gps: boolean;
  initialized_at?: string | null;
  updated_at: string;
}

export interface UserPublic {
  id: string;
  username: string;
  email: string;
  role: 'admin' | 'user' | string;
  storage_quota: number;
  storage_used: number;
  created_at: string;
}

export type MediaStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface MediaItem {
  id: string;
  user_id: string;
  object_hash: string;
  original_filename: string;
  title?: string | null;
  description?: string | null;
  status: MediaStatus;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  thumbhash?: string | null;
  taken_at: string;
  latitude?: number | null;
  longitude?: number | null;
  location_name?: string | null;
  country?: string | null;
  state?: string | null;
  city?: string | null;
  camera_make?: string | null;
  camera_model?: string | null;
  lens_model?: string | null;
  focal_length?: number | null;
  aperture?: number | null;
  shutter_speed?: string | null;
  iso?: number | null;
  exif_raw?: Record<string, unknown> | null;
  is_favorite: boolean;
  is_archived: boolean;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaVariant {
  id: string;
  media_id: string;
  variant_type: 'thumb_sm' | 'preview' | 'large';
  storage_key: string;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
}

export interface Tag {
  id: number;
  user_id: string;
  name: string;
}

export interface TagWithCount {
  id: number;
  name: string;
  media_count: number;
}

export interface MediaFaceView {
  id: string;
  media_id: string;
  person_id?: string | null;
  person_name?: string | null;
  bbox_x: number;
  bbox_y: number;
  bbox_w: number;
  bbox_h: number;
  confidence: number;
  crop_storage_key: string;
}

export interface PersonSummary {
  id: string;
  name?: string | null;
  cover_face_id?: string | null;
  is_hidden: boolean;
  face_count: number;
  created_at: string;
  updated_at: string;
}

export interface PersonDetailResponse {
  person: PersonSummary;
  items: MediaItem[];
}

export interface PlaceGroup {
  location_name: string;
  city?: string | null;
  country?: string | null;
  media_count: number;
  cover_media_id: string;
  latitude: number;
  longitude: number;
}

export interface MapPoint {
  id: string;
  latitude: number;
  longitude: number;
  title?: string | null;
  original_filename: string;
  location_name?: string | null;
  taken_at: string;
}

export interface SearchHit {
  media: MediaItem;
  score: number;
  match_reason: string;
}

export interface SearchResponse {
  query: string;
  semantic_used: boolean;
  hits: SearchHit[];
}

export interface AiStats {
  total_ready_media: number;
  embedded_media: number;
  detected_faces: number;
  total_people: number;
  geolocated_media: number;
}

export interface AiStatusResponse {
  ml_enabled: boolean;
  ml_online: boolean;
  models_ready: boolean;
  ml_error?: string | null;
  stats: AiStats;
}

export interface MediaDetailResponse {
  media: MediaItem;
  variants: MediaVariant[];
  tags: Tag[];
  faces: MediaFaceView[];
}

export interface TimelineResponse {
  items: MediaItem[];
  next_cursor?: string | null;
}

export interface TimeBucket {
  year_month: string;
  count: number;
}

export interface FilterCount {
  name: string;
  count: number;
}

export interface MediaFilters {
  cameras: FilterCount[];
  lenses: FilterCount[];
}

export interface Album {
  id: string;
  user_id: string;
  title: string;
  description?: string | null;
  cover_media_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlbumWithCount extends Album {
  item_count: number;
}

export interface AlbumDetailResponse {
  album: Album;
  items: MediaItem[];
}

export type SharePrivacy = 'public' | 'unlisted' | 'protected';
export type ShareTargetType = 'media' | 'album';

export interface ShareLink {
  id: string;
  user_id: string;
  token: string;
  target_type: ShareTargetType;
  media_id?: string | null;
  album_id?: string | null;
  privacy: SharePrivacy;
  expires_at?: string | null;
  allow_download_original: boolean;
  allow_download_resized: boolean;
  show_camera_exif: boolean;
  strip_gps: boolean;
  view_count: number;
  created_at: string;
}

export interface PublicShareResponse {
  token: string;
  target_type: ShareTargetType;
  privacy: SharePrivacy;
  allow_download_original: boolean;
  allow_download_resized: boolean;
  show_camera_exif: boolean;
  strip_gps: boolean;
  view_count: number;
  expires_at?: string | null;
  album?: Album | null;
  items: MediaItem[];
}

export interface ImportSession {
  id: string;
  user_id: string;
  source: 'takeout_zip' | 'takeout_folder' | 'google_picker' | string;
  status: 'queued' | 'running' | 'completed' | 'failed' | string;
  label: string;
  source_path?: string | null;
  picker_session_id?: string | null;
  create_albums: boolean;
  preserve_favorites: boolean;
  total_files: number;
  processed_files: number;
  imported_count: number;
  skipped_duplicate_count: number;
  failed_count: number;
  albums_created: number;
  current_item?: string | null;
  error_message?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServerFolderEntry {
  name: string;
  kind: 'zip' | 'folder' | string;
  size_bytes: number;
  item_count: number;
}

export interface ServerFolderScanResponse {
  import_dir: string;
  exists: boolean;
  loose_media_count: number;
  entries: ServerFolderEntry[];
}

export interface GoogleImportStatus {
  oauth_configured: boolean;
  client_id: string;
  has_client_secret: boolean;
  connected: boolean;
  google_email?: string | null;
  redirect_uri: string;
}

export interface GooglePickerSession {
  session_id: string;
  picker_uri: string;
  media_items_set: boolean;
}
