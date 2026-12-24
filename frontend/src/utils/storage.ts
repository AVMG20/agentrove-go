import { logger } from '@/utils/logger';

const AUTH_TOKEN_KEY = 'auth_token';
const CHAT_EVENT_ID_PREFIX = 'chat:';
const CHAT_EVENT_ID_SUFFIX = ':lastEventId';

const getStorage = (): Storage | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    return window.localStorage;
  } catch (error) {
    logger.error('LocalStorage access failed', 'storage.getStorage', error);
    return null;
  }
};

export const safeGetItem = (key: string): string | null => {
  const storageInstance = getStorage();
  if (!storageInstance) {
    return null;
  }

  try {
    return storageInstance.getItem(key);
  } catch (error) {
    logger.error('LocalStorage get failed', 'storage.safeGetItem', error);
    return null;
  }
};

export const safeSetItem = (key: string, value: string): void => {
  const storageInstance = getStorage();
  if (!storageInstance) {
    return;
  }

  try {
    storageInstance.setItem(key, value);
  } catch (error) {
    logger.error('LocalStorage set failed', 'storage.safeSetItem', error);
  }
};

const safeRemoveItem = (key: string): void => {
  const storageInstance = getStorage();
  if (!storageInstance) {
    return;
  }

  try {
    storageInstance.removeItem(key);
  } catch (error) {
    logger.error('LocalStorage remove failed', 'storage.safeRemoveItem', error);
  }
};

// Kept in memory too, so a tab without writable storage stays signed in.
let cachedToken: string | null = null;
let tokenCacheInitialized = false;
const signOutListeners = new Set<() => void>();

export const authStorage = {
  getToken: (): string | null => {
    if (!tokenCacheInitialized) {
      cachedToken = safeGetItem(AUTH_TOKEN_KEY);
      tokenCacheInitialized = true;
    }
    return cachedToken;
  },
  setToken: (token: string): void => {
    cachedToken = token;
    tokenCacheInitialized = true;
    safeSetItem(AUTH_TOKEN_KEY, token);
  },
  clearAuth: (): void => {
    cachedToken = null;
    tokenCacheInitialized = true;
    safeRemoveItem(AUTH_TOKEN_KEY);
  },
  // Fires when another tab signs out (token removed). Not fired for this tab's own clearAuth.
  onRemoteSignOut: (listener: () => void): (() => void) => {
    signOutListeners.add(listener);
    return () => signOutListeners.delete(listener);
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    // key === null is localStorage.clear() in another tab.
    if (event.key !== null && event.key !== AUTH_TOKEN_KEY) return;
    const wasSignedIn = cachedToken !== null;
    cachedToken = event.key === null ? null : event.newValue;
    tokenCacheInitialized = true;
    if (wasSignedIn && cachedToken === null) {
      signOutListeners.forEach((listener) => listener());
    }
  });
}

// Stream positions used to live here, one key per chat (utils/streamCursor.ts
// has them now); drop what earlier versions left behind.
export function removeStoredStreamCursors(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    for (const key of Object.keys(storage)) {
      if (key.startsWith(CHAT_EVENT_ID_PREFIX) && key.endsWith(CHAT_EVENT_ID_SUFFIX)) {
        storage.removeItem(key);
      }
    }
  } catch (error) {
    logger.error('LocalStorage cleanup failed', 'storage.removeStoredStreamCursors', error);
  }
}
