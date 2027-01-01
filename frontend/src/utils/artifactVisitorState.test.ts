// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadVisitorState,
  MAX_ARTIFACT_BYTES,
  MAX_TOTAL_BYTES,
  setVisitorState,
} from './artifactVisitorState';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

// A value of n characters takes 2n bytes, plus its quotes and key.
const text = (bytes: number) => 'x'.repeat(bytes / 2);

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('visitor state', () => {
  it('loads what was saved, one entry per key', () => {
    setVisitorState(A, 'done', true);
    setVisitorState(A, 'form', { name: 'x' });

    expect(localStorage.getItem(`artifact-state:${A}:done`)).toBe('true');
    expect(loadVisitorState(A)).toEqual({
      state: { done: true, form: { name: 'x' } },
      persistent: true,
    });
  });

  it('keeps artifacts apart from each other and from the app', () => {
    localStorage.setItem('auth_token', 'secret');
    setVisitorState(A, 'k', 'a');
    setVisitorState(B, 'k', 'b');
    setVisitorState(A, `../${B}:k`, 'escape');
    setVisitorState(A, 'auth_token', 'overwritten');

    expect(loadVisitorState(B).state).toEqual({ k: 'b' });
    expect(Object.keys(loadVisitorState(A).state).sort()).toEqual([`../${B}:k`, 'auth_token', 'k']);
    expect(localStorage.getItem('auth_token')).toBe('secret');
  });

  it('deletes a key on null', () => {
    setVisitorState(A, 'k', 1);
    setVisitorState(A, 'k', null);

    expect(loadVisitorState(A).state).toEqual({});
    expect(localStorage.length).toBe(0);
  });

  it('treats __proto__ as a plain key', () => {
    setVisitorState(A, '__proto__', { polluted: true });

    const { state } = loadVisitorState(A);
    expect(Object.keys(state)).toEqual(['__proto__']);
    expect((state as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('skips a damaged entry', () => {
    setVisitorState(A, 'ok', 1);
    localStorage.setItem(`artifact-state:${A}:bad`, '{');

    expect(loadVisitorState(A).state).toEqual({ ok: 1 });
  });

  it('rejects writes over the cap per artifact and keeps the old value', () => {
    expect(setVisitorState(A, 'k', 'old')).toBe(true);
    expect(setVisitorState(A, 'k', text(MAX_ARTIFACT_BYTES))).toBe(false);
    expect(loadVisitorState(A).state).toEqual({ k: 'old' });

    expect(setVisitorState(A, 'half', text(MAX_ARTIFACT_BYTES / 2))).toBe(true);
    expect(setVisitorState(A, 'half', text(MAX_ARTIFACT_BYTES / 2))).toBe(true);
    expect(setVisitorState(A, 'other', text(MAX_ARTIFACT_BYTES / 2))).toBe(false);
    expect(setVisitorState(B, 'other', text(MAX_ARTIFACT_BYTES / 2))).toBe(true);
  });

  it('caps the state of all artifacts together, and deleting frees room', () => {
    const big = text(MAX_ARTIFACT_BYTES - 1_000);
    const count = Math.floor(MAX_TOTAL_BYTES / (MAX_ARTIFACT_BYTES - 1_000));
    for (let i = 0; i < count; i++) expect(setVisitorState(`id-${i}`, 'k', big)).toBe(true);

    expect(setVisitorState(A, 'k', big)).toBe(false);
    setVisitorState('id-0', 'k', null);
    expect(setVisitorState(A, 'k', big)).toBe(true);
  });

  it('survives a full quota', () => {
    setVisitorState(A, 'k', 'old');
    const real = localStorage;
    vi.stubGlobal('localStorage', {
      get length() {
        return real.length;
      },
      key: (i: number) => real.key(i),
      getItem: (k: string) => real.getItem(k),
      removeItem: (k: string) => real.removeItem(k),
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });

    expect(setVisitorState(A, 'k', 'new')).toBe(false);
    expect(loadVisitorState(A)).toEqual({ state: { k: 'old' }, persistent: false });
  });
});
