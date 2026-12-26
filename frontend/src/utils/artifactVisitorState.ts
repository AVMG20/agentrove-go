// Kit.store state of an artifact's non-owner viewers, kept in their own
// browser. One entry per key, so two tabs only overwrite the keys they both
// write, and outside the artifact's version, so state survives new versions.
const PREFIX = 'artifact-state:';
// Outside PREFIX, so a leftover probe never counts or loads as state.
const PROBE_KEY = 'artifact-state-probe';

// The app's own data shares this storage (about 5 MB per origin) and artifact
// pages are untrusted, so they only get part of it.
export const MAX_ARTIFACT_BYTES = 500_000;
export const MAX_TOTAL_BYTES = 2_000_000;

// The artifact id comes from the viewer, never from the page. It's a UUID, so
// no page key can turn one artifact's prefix into another's.
const artifactPrefix = (artifactId: string) => `${PREFIX}${artifactId}:`;

// Browsers store UTF-16, two bytes per unit.
const entryBytes = (key: string, value: string) => (key.length + value.length) * 2;

function stateKeys(storage: Storage, prefix: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

function canWrite(): boolean {
  try {
    localStorage.setItem(PROBE_KEY, '1');
    localStorage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

function readState(artifactId: string): Record<string, unknown> {
  const prefix = artifactPrefix(artifactId);
  const entries: [string, unknown][] = [];
  try {
    for (const key of stateKeys(localStorage, prefix)) {
      try {
        entries.push([key.slice(prefix.length), JSON.parse(localStorage.getItem(key) ?? 'null')]);
      } catch {
        // One damaged entry shouldn't lose the others.
      }
    }
  } catch {
    // Storage is blocked: the page starts empty and keeps state in memory.
  }
  // fromEntries defines own properties, so a "__proto__" key stays plain data.
  return Object.fromEntries(entries);
}

export function loadVisitorState(artifactId: string): {
  state: Record<string, unknown>;
  persistent: boolean;
} {
  return { state: readState(artifactId), persistent: canWrite() };
}

// Stores one key; null deletes it. Returns false when the write was rejected
// (over a cap, no quota left, storage blocked), leaving the old value.
export function setVisitorState(artifactId: string, key: string, value: unknown): boolean {
  const ownPrefix = artifactPrefix(artifactId);
  const entryKey = ownPrefix + key;
  try {
    if (value === null || value === undefined) {
      localStorage.removeItem(entryKey);
      return true;
    }
    const json = JSON.stringify(value);
    let own = entryBytes(entryKey, json);
    if (own > MAX_ARTIFACT_BYTES) return false;
    let total = own;
    for (const other of stateKeys(localStorage, PREFIX)) {
      if (other === entryKey) continue;
      const bytes = entryBytes(other, localStorage.getItem(other) ?? '');
      total += bytes;
      if (other.startsWith(ownPrefix)) own += bytes;
    }
    if (own > MAX_ARTIFACT_BYTES || total > MAX_TOTAL_BYTES) return false;
    localStorage.setItem(entryKey, json);
    return true;
  } catch {
    return false;
  }
}
