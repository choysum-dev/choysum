// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  readTreeLayoutWidthPref,
  treeLayoutWidthStorageKey,
  writeTreeLayoutWidthPref,
} from './treeLayoutWidthPrefs';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  } as Storage;
}

test('readTreeLayoutWidthPref defaults to auto', () => {
  const storage = memoryStorage();
  expect(readTreeLayoutWidthPref('SandboxRecord_ListKanban', 'u1', storage)).toEqual({
    mode: 'auto',
  });
});

test('writeTreeLayoutWidthPref stores a manual pixel width per user and scope', () => {
  const storage = memoryStorage();
  writeTreeLayoutWidthPref('SandboxRecord_ListKanban', 'u1', { mode: 'manual', px: 260 }, storage);
  expect(readTreeLayoutWidthPref('SandboxRecord_ListKanban', 'u1', storage)).toEqual({
    mode: 'manual',
    px: 260,
  });
  expect(readTreeLayoutWidthPref('SandboxRecord_ListKanban', 'u2', storage)).toEqual({
    mode: 'auto',
  });
  expect(storage.getItem(treeLayoutWidthStorageKey('u1'))).toContain('260');
});

test('readTreeLayoutWidthPref falls back when storage is missing or JSON is invalid', () => {
  expect(readTreeLayoutWidthPref('scope', 'u1', null)).toEqual({ mode: 'auto' });
  const storage = memoryStorage();
  storage.setItem(treeLayoutWidthStorageKey('u1'), '{bad');
  expect(readTreeLayoutWidthPref('scope', 'u1', storage)).toEqual({ mode: 'auto' });
  storage.setItem(treeLayoutWidthStorageKey('u1'), '[]');
  expect(readTreeLayoutWidthPref('scope', 'u1', storage)).toEqual({ mode: 'auto' });
});

test('readTreeLayoutWidthPref uses localStorage when storage is omitted', () => {
  expect(readTreeLayoutWidthPref('missing-scope', 'u-local')).toEqual({ mode: 'auto' });
});

test('readTreeLayoutWidthPref returns auto when localStorage access throws', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked');
    },
  });
  try {
    expect(readTreeLayoutWidthPref('scope', 'u1')).toEqual({ mode: 'auto' });
  } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    else delete (globalThis as any).localStorage;
  }
});

test('writeTreeLayoutWidthPref auto clears a previous manual width', () => {
  const storage = memoryStorage();
  writeTreeLayoutWidthPref('scope', 'u1', { mode: 'manual', px: 300 }, storage);
  writeTreeLayoutWidthPref('scope', 'u1', { mode: 'auto' }, storage);
  expect(readTreeLayoutWidthPref('scope', 'u1', storage)).toEqual({ mode: 'auto' });
});
