import type {
  AiStatusResponse,
  Album,
  AlbumDetailResponse,
  AlbumWithCount,
  AppSettings,
  GoogleImportStatus,
  GooglePickerSession,
  ImportSession,
  MapPoint,
  MediaDetailResponse,
  MediaFilters,
  MediaItem,
  PersonDetailResponse,
  PersonSummary,
  PlaceGroup,
  PublicShareResponse,
  SearchResponse,
  ServerFolderScanResponse,
  SetupStatus,
  ShareLink,
  SharePrivacy,
  ShareTargetType,
  Tag,
  TagWithCount,
  TimeBucket,
  TimelineResponse,
  UserPublic,
} from '../types/api';

const TOKEN_KEY = 'mephotos_token';

/**
 * Backend API origin for split deployment (e.g. Cloudflare Pages frontend + Ubuntu API backend).
 * Leave VITE_API_BASE_URL unset for same-origin or local Vite proxy.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

export function getStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token: string) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  const token = getStoredToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(apiUrl(path), { ...init, headers });
  if (res.status === 204) {
    return undefined as unknown as T;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiHttpError(res.status, data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function mediaFileUrl(
  mediaId: string,
  variant: 'thumb_sm' | 'preview' | 'large' | 'original' = 'thumb_sm',
  download = false,
): string {
  const params = new URLSearchParams({ variant, token: getStoredToken() });
  if (download) params.set('download', 'true');
  return apiUrl(`/api/v1/media/${mediaId}/file?${params.toString()}`);
}

export function faceCropUrl(faceId: string): string {
  const params = new URLSearchParams({ token: getStoredToken() });
  return apiUrl(`/api/v1/faces/${faceId}/crop?${params.toString()}`);
}

export function publicShareFileUrl(
  token: string,
  opts: {
    mediaId?: string;
    variant?: 'thumb_sm' | 'preview' | 'large' | 'original';
    password?: string;
    download?: boolean;
  } = {},
): string {
  const params = new URLSearchParams();
  if (opts.variant) params.set('variant', opts.variant);
  if (opts.mediaId) params.set('media_id', opts.mediaId);
  if (opts.password) params.set('password', opts.password);
  if (opts.download) params.set('download', 'true');
  return apiUrl(`/api/v1/public/shares/${encodeURIComponent(token)}/file?${params.toString()}`);
}

export const api = {
  getSetupStatus: () => request<SetupStatus>('/api/v1/setup/status'),

  initSetup: (payload: {
    username: string;
    email: string;
    password: string;
    site_name: string;
    public_base_url: string;
    allow_registration: boolean;
    default_quota_gb: number;
    default_strip_gps: boolean;
  }) =>
    request<{ token: string; user: UserPublic; settings: AppSettings }>('/api/v1/setup/init', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (identifier: string, password: string) =>
    request<{ token: string; user: UserPublic }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),

  register: (username: string, email: string, password: string) =>
    request<{ token: string; user: UserPublic }>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, email, password }),
    }),

  me: () => request<UserPublic>('/api/v1/auth/me'),

  getTimeline: (params: {
    cursor?: string | null;
    limit?: number;
    favorite?: boolean;
    camera?: string;
    lens?: string;
    tag?: string;
    archived?: boolean;
    trashed?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.favorite !== undefined) qs.set('favorite', String(params.favorite));
    if (params.camera) qs.set('camera', params.camera);
    if (params.lens) qs.set('lens', params.lens);
    if (params.tag) qs.set('tag', params.tag);
    if (params.archived) qs.set('archived', 'true');
    if (params.trashed) qs.set('trashed', 'true');
    return request<TimelineResponse>(`/api/v1/media/timeline?${qs.toString()}`);
  },

  getBuckets: () => request<{ buckets: TimeBucket[] }>('/api/v1/media/buckets'),
  getFilters: () => request<MediaFilters>('/api/v1/media/filters'),
  getMediaDetail: (id: string) => request<MediaDetailResponse>(`/api/v1/media/${id}`),

  updateMedia: (
    id: string,
    payload: {
      title?: string;
      description?: string;
      is_favorite?: boolean;
      is_archived?: boolean;
    },
  ) =>
    request<MediaItem>(`/api/v1/media/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteMedia: (id: string, permanent = false) =>
    request<void>(`/api/v1/media/${id}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    }),

  restoreMedia: (id: string) =>
    request<void>(`/api/v1/media/${id}/restore`, { method: 'POST' }),

  listAlbums: () => request<AlbumWithCount[]>('/api/v1/albums'),
  createAlbum: (title: string, description?: string) =>
    request<Album>('/api/v1/albums', {
      method: 'POST',
      body: JSON.stringify({ title, description: description || null }),
    }),
  getAlbumDetail: (id: string) => request<AlbumDetailResponse>(`/api/v1/albums/${id}`),
  deleteAlbum: (id: string) => request<void>(`/api/v1/albums/${id}`, { method: 'DELETE' }),
  addItemsToAlbum: (albumId: string, mediaIds: string[]) =>
    request<{ added: number }>(`/api/v1/albums/${albumId}/items`, {
      method: 'POST',
      body: JSON.stringify({ media_ids: mediaIds }),
    }),
  removeItemFromAlbum: (albumId: string, mediaId: string) =>
    request<void>(`/api/v1/albums/${albumId}/items/${mediaId}`, { method: 'DELETE' }),

  listTags: () => request<TagWithCount[]>('/api/v1/tags'),
  addTagToMedia: (mediaId: string, name: string) =>
    request<Tag>(`/api/v1/media/${mediaId}/tags`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  removeTagFromMedia: (mediaId: string, tagId: number) =>
    request<void>(`/api/v1/media/${mediaId}/tags/${tagId}`, { method: 'DELETE' }),

  listShares: () => request<ShareLink[]>('/api/v1/shares'),
  createShare: (payload: {
    target_type: ShareTargetType;
    media_id?: string | null;
    album_id?: string | null;
    privacy: SharePrivacy;
    password?: string | null;
    expires_at?: string | null;
    allow_download_original: boolean;
    allow_download_resized: boolean;
    show_camera_exif: boolean;
    strip_gps: boolean;
  }) =>
    request<ShareLink>('/api/v1/shares', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteShare: (id: string) => request<void>(`/api/v1/shares/${id}`, { method: 'DELETE' }),

  getPublicShare: (token: string, password?: string) => {
    const qs = password ? `?password=${encodeURIComponent(password)}` : '';
    return request<PublicShareResponse>(
      `/api/v1/public/shares/${encodeURIComponent(token)}${qs}`,
    );
  },

  getAdminSettings: () => request<AppSettings>('/api/v1/admin/settings'),
  updateAdminSettings: (payload: {
    site_name?: string;
    public_base_url?: string;
    allow_registration?: boolean;
    default_quota_gb?: number;
    default_strip_gps?: boolean;
  }) =>
    request<AppSettings>('/api/v1/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  search: (q: string, mode: 'all' | 'semantic' | 'location' | 'metadata' = 'all') => {
    const qs = new URLSearchParams({ q, mode });
    return request<SearchResponse>(`/api/v1/search?${qs.toString()}`);
  },

  listPeople: (includeHidden = false) =>
    request<PersonSummary[]>(`/api/v1/people?include_hidden=${includeHidden}`),
  getPersonDetail: (id: string) => request<PersonDetailResponse>(`/api/v1/people/${id}`),
  updatePerson: (id: string, payload: { name?: string; is_hidden?: boolean }) =>
    request<PersonSummary>(`/api/v1/people/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  mergePeople: (targetId: string, sourceIds: string[]) =>
    request<PersonSummary>('/api/v1/people/merge', {
      method: 'POST',
      body: JSON.stringify({ target_id: targetId, source_ids: sourceIds }),
    }),

  listPlaces: () => request<PlaceGroup[]>('/api/v1/places'),
  listMapPoints: () => request<MapPoint[]>('/api/v1/places/map'),

  getAiStatus: () => request<AiStatusResponse>('/api/v1/admin/ai/status'),
  triggerAiReindex: (force = false) =>
    request<{ queued: number }>('/api/v1/admin/ai/reindex', {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),

  // Google Photos Import & Sync
  listImportSessions: () => request<ImportSession[]>('/api/v1/import/sessions'),
  deleteImportSession: (id: string) =>
    request<void>(`/api/v1/import/sessions/${id}`, { method: 'DELETE' }),

  scanImportServerFolder: () =>
    request<ServerFolderScanResponse>('/api/v1/import/server-folder/scan'),
  startImportServerFolder: (payload: {
    target?: string | null;
    create_albums: boolean;
    preserve_favorites: boolean;
  }) =>
    request<ImportSession>('/api/v1/import/server-folder/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadTakeoutZipWithProgress: (
    file: File,
    options: { create_albums: boolean; preserve_favorites: boolean },
    onProgress: (pct: number, loadedBytes: number) => void,
  ): Promise<ImportSession> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', apiUrl('/api/v1/import/takeout/upload'));
      const token = getStoredToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded);
        }
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            onProgress(100, file.size);
            resolve(data as ImportSession);
          } else {
            reject(new ApiHttpError(xhr.status, data.error || `Tải lên thất bại (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Tải lên thất bại (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Lỗi kết nối mạng khi tải tệp .zip'));

      const formData = new FormData();
      formData.append('create_albums', String(options.create_albums));
      formData.append('preserve_favorites', String(options.preserve_favorites));
      formData.append('file', file);
      xhr.send(formData);
    });
  },

  getGoogleImportStatus: () => request<GoogleImportStatus>('/api/v1/import/google/status'),
  saveGoogleImportConfig: (payload: { client_id: string; client_secret?: string }) =>
    request<GoogleImportStatus>('/api/v1/import/google/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  createGoogleAuthUrl: () =>
    request<{ auth_url: string; redirect_uri: string }>('/api/v1/import/google/auth-url', {
      method: 'POST',
    }),
  disconnectGoogle: () =>
    request<void>('/api/v1/import/google/disconnect', { method: 'DELETE' }),
  createGooglePickerSession: () =>
    request<GooglePickerSession>('/api/v1/import/google/picker/session', {
      method: 'POST',
    }),
  getGooglePickerSessionStatus: (sessionId: string) =>
    request<{ session_id: string; media_items_set: boolean }>(
      `/api/v1/import/google/picker/session/${encodeURIComponent(sessionId)}`,
    ),
  startGooglePickerSync: (sessionId: string) =>
    request<ImportSession>(
      `/api/v1/import/google/picker/session/${encodeURIComponent(sessionId)}/sync`,
      { method: 'POST' },
    ),

  uploadFileWithProgress: (
    file: File,
    onProgress: (pct: number, loadedBytes: number, speedBps: number) => void,
  ): Promise<{ media_id: string; blake3_hash: string; size_bytes: number; status: string }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const startedAt = performance.now();
      xhr.open('POST', apiUrl('/api/v1/uploads'));
      const token = getStoredToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
          const speed = ev.loaded / elapsedSec;
          onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded, speed);
        }
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
            onProgress(100, file.size, file.size / elapsedSec);
            resolve(data);
          } else {
            reject(new ApiHttpError(xhr.status, data.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during upload'));

      const formData = new FormData();
      formData.append('file', file);
      xhr.send(formData);
    });
  },
};
