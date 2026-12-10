export type DocumentData = Record<string, unknown>;

type Ref = { kind: 'doc' | 'collection'; collection: string; id?: string };
type QueryRef = Ref & { orderField?: string; direction?: 'asc' | 'desc' };

export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
  getIdToken(forceRefresh?: boolean): Promise<string>;
  getIdTokenResult(): Promise<{ signInProvider: string; claims: Record<string, unknown> }>;
}

const listeners = new Set<(user: AppUser | null) => void>();
let sessionToken = sessionStorage.getItem('mandal_admin_session') || '';

function makeUser(data: { uid: string; email: string; displayName?: string; authTime?: number }): AppUser {
  return {
    uid: data.uid,
    email: data.email,
    displayName: data.displayName || 'Mandal Administrator',
    emailVerified: true,
    getIdToken: async () => sessionToken,
    getIdTokenResult: async () => ({
      signInProvider: 'password',
      claims: { auth_time: data.authTime || Math.floor(Date.now() / 1000) },
    }),
  };
}

export const auth: { currentUser: AppUser | null } = { currentUser: null };
export const db = {};

function notifyAuth() { listeners.forEach((listener) => listener(auth.currentUser)); }
function authHeaders(): Record<string, string> {
  return sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {};
}

const REQUEST_TIMEOUT_MS = 15_000;
const GET_RETRY_DELAYS_MS = [400, 1000];

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function jsonRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const method = String(init.method || 'GET').toUpperCase();
  const isIdempotentGet = method === 'GET';
  const maxAttempts = isIdempotentGet ? GET_RETRY_DELAYS_MS.length + 1 : 1;

  let lastError: (Error & { code?: string }) | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const response = await fetchWithTimeout(url, {
        ...init,
        cache: isIdempotentGet ? 'no-store' : init.cache,
        headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(init.headers || {}) },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 403 && sessionToken && url.startsWith('/api/documents/')) {
          sessionToken = '';
          sessionStorage.removeItem('mandal_admin_session');
          if (auth.currentUser) {
            auth.currentUser = null;
            notifyAuth();
          }
        }
        const error = new Error(body.error || `Request failed (${response.status})`) as Error & {
          code?: string;
          status?: number;
        };
        error.code = body.code || (response.status === 403 ? 'permission-denied' : 'network');
        error.status = response.status;

        const retryableStatus =
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504 ||
          response.status === 408 ||
          response.status === 429;
        if (
          isIdempotentGet &&
          retryableStatus &&
          body.code !== 'DB_QUOTA_EXCEEDED' &&
          attempt < maxAttempts - 1
        ) {
          lastError = error;
          await new Promise((resolve) => setTimeout(resolve, GET_RETRY_DELAYS_MS[attempt]));
          continue;
        }
        throw error;
      }
      return body as T;
    } catch (err) {
      const normalized = (
        err instanceof Error ? err : new Error(String(err))
      ) as Error & { code?: string; status?: number };
      if (!normalized.code) {
        normalized.code = 'network';
      }
      const isNetworkOrAbort =
        normalized.name === 'AbortError' ||
        normalized.name === 'TypeError' ||
        (normalized.code === 'network' && !normalized.status);
      if (isIdempotentGet && isNetworkOrAbort && attempt < maxAttempts - 1) {
        lastError = normalized;
        await new Promise((resolve) => setTimeout(resolve, GET_RETRY_DELAYS_MS[attempt]));
        continue;
      }
      throw normalized;
    }
  }

  throw lastError || Object.assign(new Error('Network request failed'), { code: 'network' });
}

if (sessionToken) {
  void jsonRequest<{ user: { uid: string; email: string; displayName?: string; authTime?: number } | null }>('/api/auth/me')
    .then(({ user }) => {
      if (!user && sessionToken) {
        sessionToken = '';
        sessionStorage.removeItem('mandal_admin_session');
      }
      auth.currentUser = user ? makeUser(user) : null;
      notifyAuth();
    })
    .catch((err) => {
      // Only clear stored admin token if server explicitly rejected it; preserve session on transient network blips
      if (err?.code === 'permission-denied' || err?.status === 401 || err?.status === 403) {
        sessionToken = '';
        sessionStorage.removeItem('mandal_admin_session');
        auth.currentUser = null;
      }
      notifyAuth();
    });
}

export function onIdTokenChanged(_auth: typeof auth, listener: (user: AppUser | null) => void) {
  listeners.add(listener);
  queueMicrotask(() => listener(auth.currentUser));
  return () => listeners.delete(listener);
}

export async function signInWithEmailAndPassword(_auth: typeof auth, email: string, password: string) {
  const result = await jsonRequest<{ token: string; user: { uid: string; email: string; displayName?: string; authTime?: number } }>('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ username: email, password }),
  });
  sessionToken = result.token;
  sessionStorage.setItem('mandal_admin_session', sessionToken);
  auth.currentUser = makeUser(result.user);
  notifyAuth();
  notifySnapshots();
  return { user: auth.currentUser };
}

export async function signOut(_auth?: typeof auth) {
  if (sessionToken) await jsonRequest('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  sessionToken = '';
  sessionStorage.removeItem('mandal_admin_session');
  auth.currentUser = null;
  notifyAuth();
}

export async function updatePassword(user: AppUser, newPassword: string) {
  if (!user || user.uid !== auth.currentUser?.uid) throw Object.assign(new Error('Administrator session required.'), { code: 'admin/identity' });
  await jsonRequest('/api/auth/password', { method: 'PUT', body: JSON.stringify({ password: newPassword }) });
}

export function collection(_db: unknown, name: string): Ref { return { kind: 'collection', collection: name }; }
export function doc(_db: unknown, collectionName: string, id: string): Ref { return { kind: 'doc', collection: collectionName, id }; }
export function orderBy(field: string, direction: 'asc' | 'desc' = 'asc') { return { field, direction }; }
export function query(ref: Ref, ordering?: { field: string; direction: 'asc' | 'desc' }): QueryRef {
  return { ...ref, orderField: ordering?.field, direction: ordering?.direction };
}
export function serverTimestamp() { return { __serverTimestamp: true }; }

function snapshot(id: string, data: DocumentData | null) {
  return { id, exists: () => data !== null, data: () => data || {}, metadata: { fromCache: false } };
}

export async function getDoc(ref: Ref) {
  const result = await jsonRequest<{ document?: DocumentData | null }>(`/api/documents/${encodeURIComponent(ref.collection)}/${encodeURIComponent(ref.id || '')}`);
  return snapshot(ref.id || '', result?.document ?? null);
}

async function listDocuments(ref: QueryRef) {
  const params = new URLSearchParams();
  if (ref.orderField) params.set('orderBy', ref.orderField);
  if (ref.direction) params.set('direction', ref.direction);
  const result = await jsonRequest<{ documents?: Array<{ id: string; data: DocumentData }> }>(`/api/documents/${encodeURIComponent(ref.collection)}?${params}`);
  const documents = Array.isArray(result?.documents) ? result.documents : [];
  return {
    docs: documents.map((item) => snapshot(item.id, item.data)),
    empty: documents.length === 0,
    metadata: { fromCache: false },
  };
}

const BASE_POLL_INTERVAL_MS = 60_000;
const INITIAL_RETRY_DELAYS_MS = [3_000, 6_000, 12_000, 25_000, 60_000];
const MAX_BACKOFF_INTERVAL_MS = 180_000;

const activeSnapshotLoaders = new Set<() => void>();
function notifySnapshots() {
  activeSnapshotLoaders.forEach((load) => {
    try {
      load();
    } catch {
      // Ignore individual listener errors
    }
  });
}

export function refreshSnapshots() {
  notifySnapshots();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    notifySnapshots();
  });
}

export function onSnapshot(ref: QueryRef, next: (value: any) => void, error?: (error: any) => void): () => void;
export function onSnapshot(ref: QueryRef, options: Record<string, unknown>, next: (value: any) => void, error?: (error: any) => void): () => void;
export function onSnapshot(ref: QueryRef, ...args: any[]) {
  const callbacks = args.filter((value) => typeof value === 'function') as Array<(value: unknown) => void>;
  const success = callbacks[0];
  const failure = callbacks[1];
  let stopped = false;
  let inFlight = false;
  let hasSucceededOnce = false;
  let consecutiveFailures = 0;
  let timerId: number | null = null;

  const clearScheduled = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const scheduleNext = () => {
    clearScheduled();
    if (stopped) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    let delay = BASE_POLL_INTERVAL_MS;
    if (consecutiveFailures > 0) {
      if (!hasSucceededOnce) {
        const idx = Math.min(consecutiveFailures - 1, INITIAL_RETRY_DELAYS_MS.length - 1);
        delay = INITIAL_RETRY_DELAYS_MS[idx];
      } else {
        delay = Math.min(
          BASE_POLL_INTERVAL_MS * Math.pow(1.5, consecutiveFailures - 1),
          MAX_BACKOFF_INTERVAL_MS
        );
      }
    }
    timerId = window.setTimeout(() => {
      void load(false);
    }, delay);
  };

  const load = async (force = false) => {
    if (stopped || inFlight) return;
    if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    inFlight = true;
    clearScheduled();
    try {
      const value = ref.kind === 'doc' ? await getDoc(ref) : await listDocuments(ref);
      hasSucceededOnce = true;
      consecutiveFailures = 0;
      if (!stopped) success?.(value);
    } catch (err) {
      consecutiveFailures = Math.min(consecutiveFailures + 1, 5);
      if (!stopped && failure) {
        try {
          failure(err);
        } catch {
          // Prevent unhandled promise rejection inside polling loop
        }
      }
    } finally {
      inFlight = false;
      scheduleNext();
    }
  };

  const triggerLoad = () => {
    consecutiveFailures = 0;
    void load(true);
  };

  const handleVisibilityChange = () => {
    if (stopped) return;
    if (document.visibilityState === 'visible') {
      void load(true);
    } else {
      clearScheduled();
    }
  };

  activeSnapshotLoaders.add(triggerLoad);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  void load(true);

  return () => {
    stopped = true;
    clearScheduled();
    activeSnapshotLoaders.delete(triggerLoad);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}

function normalizeTimestamps(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeTimestamps);
  if (value && typeof value === 'object') {
    if ((value as { __serverTimestamp?: boolean }).__serverTimestamp) return new Date().toISOString();
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, normalizeTimestamps(child)]));
  }
  return value;
}

export async function setDoc(ref: Ref, data: DocumentData, options?: { merge?: boolean }) {
  await jsonRequest(`/api/documents/${encodeURIComponent(ref.collection)}/${encodeURIComponent(ref.id || '')}`, {
    method: 'PUT', body: JSON.stringify({ data: normalizeTimestamps(data), merge: Boolean(options?.merge) }),
  });
  notifySnapshots();
}
export async function updateDoc(ref: Ref, data: DocumentData) { return setDoc(ref, data, { merge: true }); }

export function writeBatch(_db: unknown) {
  const operations: Array<{
    type: 'set' | 'update' | 'delete';
    collection: string;
    id: string;
    data?: DocumentData;
    merge?: boolean;
  }> = [];
  return {
    set(ref: Ref, data: DocumentData, options?: { merge?: boolean }) {
      operations.push({
        type: 'set',
        collection: ref.collection,
        id: ref.id || '',
        data: normalizeTimestamps(data) as DocumentData,
        merge: Boolean(options?.merge),
      });
    },
    update(ref: Ref, data: DocumentData) {
      operations.push({
        type: 'update',
        collection: ref.collection,
        id: ref.id || '',
        data: normalizeTimestamps(data) as DocumentData,
        merge: true,
      });
    },
    delete(ref: Ref) {
      operations.push({
        type: 'delete',
        collection: ref.collection,
        id: ref.id || '',
      });
    },
    async commit() {
      await jsonRequest('/api/documents/batch', { method: 'POST', body: JSON.stringify({ operations }) });
      notifySnapshots();
    },
  };
}

export enum OperationType { CREATE = 'create', UPDATE = 'update', DELETE = 'delete', LIST = 'list', GET = 'get', WRITE = 'write' }
export function handleDatabaseError(error: unknown, _operationType: OperationType, _path: string | null): never {
  throw error instanceof Error ? error : new Error(String(error));
}

