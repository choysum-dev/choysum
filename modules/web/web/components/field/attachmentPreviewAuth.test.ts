// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { setTokenProvider } from '@/core/web/rpc';
import {
  downloadAttachmentFromUrl,
  fetchAuthenticatedPreviewAsDataUrl,
  isInternalDocumentAttachmentContentUrl,
  stripUrlQueryToken,
} from './attachmentPreviewAuth';

function resetTokenProvider() {
  setTokenProvider({
    getToken: async () => null,
    refreshToken: async () => false,
    shouldRefreshToken: async () => false,
  });
}

beforeEach(() => {
  resetTokenProvider();
});

afterEach(() => {
  resetTokenProvider();
  delete (globalThis as any).fetch;
});

test('isInternalDocumentAttachmentContentUrl: accepts binding content paths', () => {
  expect(isInternalDocumentAttachmentContentUrl(undefined)).toBe(false);
  expect(isInternalDocumentAttachmentContentUrl('')).toBe(false);
  expect(isInternalDocumentAttachmentContentUrl('/_document/attachments/b1/content')).toBe(true);
  expect(isInternalDocumentAttachmentContentUrl('/_document/attachments/b1/content?token=x')).toBe(true);
  expect(isInternalDocumentAttachmentContentUrl('data:image/png;base64,aa')).toBe(false);
  expect(isInternalDocumentAttachmentContentUrl('blob:http://localhost/1')).toBe(false);
  expect(isInternalDocumentAttachmentContentUrl('/_document/uploads/u1')).toBe(false);
  expect(isInternalDocumentAttachmentContentUrl('/_document/attachments/b1/meta')).toBe(false);

  const previousLocation = globalThis.location;
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { origin: 'https://app.example', href: 'https://app.example/web/' },
  });
  try {
    expect(isInternalDocumentAttachmentContentUrl('https://app.example/_document/attachments/b1/content')).toBe(true);
    expect(isInternalDocumentAttachmentContentUrl('https://other.example/_document/attachments/b1/content')).toBe(false);
  } finally {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: previousLocation });
  }
  expect(isInternalDocumentAttachmentContentUrl('https://evil.example/_document/attachments/b1/content')).toBe(false);
  expect(isInternalDocumentAttachmentContentUrl('not a url ::')).toBe(false);
});

test('stripUrlQueryToken: removes token query param from relative urls', () => {
  expect(stripUrlQueryToken('')).toBe('');
  expect(stripUrlQueryToken('/_document/attachments/b1/content?token=abc&x=1')).toBe(
    '/_document/attachments/b1/content?x=1'
  );
  expect(stripUrlQueryToken('/_document/attachments/b1/content?token=abc')).toBe('/_document/attachments/b1/content');
  expect(stripUrlQueryToken('/_document/attachments/b1/content?token=abc#frag')).toBe(
    '/_document/attachments/b1/content#frag'
  );
  expect(stripUrlQueryToken('/_document/attachments/b1/content')).toBe('/_document/attachments/b1/content');
});

test('fetchAuthenticatedPreviewAsDataUrl: loads with Bearer and returns data url', async () => {
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => false,
  });

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  (globalThis as any).fetch = async (input: RequestInfo, init?: RequestInit) => {
    expect(String(input)).toBe('/_document/attachments/b1/content');
    expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer preview-token');
    return {
      ok: true,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'content-type' ? 'image/png' : null),
      },
      blob: async () => new Blob([png], { type: 'image/png' }),
    };
  };

  const dataUrl = await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content?token=stale');
  expect(dataUrl).toMatch(/^data:image\/png;base64,/);
});

test('fetchAuthenticatedPreviewAsDataUrl: chunks large blobs when converting to data url', async () => {
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => false,
  });

  // Larger than the 0x8000 chunk size used by blobToDataUrl.
  const bytes = new Uint8Array(0x8000 + 17);
  bytes.fill(0x61);
  (globalThis as any).fetch = async () => ({
    ok: true,
    headers: { get: () => 'application/octet-stream' },
    blob: async () => new Blob([bytes], { type: 'application/octet-stream' }),
  });

  const dataUrl = await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content');
  expect(dataUrl).toMatch(/^data:application\/octet-stream;base64,/);
  expect((dataUrl || '').length).toBeGreaterThan(100);
});

test('fetchAuthenticatedPreviewAsDataUrl: returns undefined on non-ok response', async () => {
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => false,
  });
  (globalThis as any).fetch = async () => ({
    ok: false,
    headers: { get: () => 'application/json' },
    blob: async () => new Blob([]),
  });

  expect(await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content')).toBeUndefined();
});

test('fetchAuthenticatedPreviewAsDataUrl: empty/auth/type failure paths', async () => {
  expect(await fetchAuthenticatedPreviewAsDataUrl('/_document/uploads/u1')).toBeUndefined();

  let fetchedWhileUnauthed = 0;
  (globalThis as any).fetch = async () => {
    fetchedWhileUnauthed += 1;
    return {
      ok: true,
      headers: { get: () => 'image/png' },
      blob: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }),
    };
  };
  expect(typeof (globalThis as any).fetch).toBe('function');
  setTokenProvider({
    getToken: async () => null,
    refreshToken: async () => false,
    shouldRefreshToken: async () => false,
  });
  expect(await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content')).toBeUndefined();
  expect(fetchedWhileUnauthed).toBe(0);

  let fetchedAfterRefreshError = 0;
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => {
      throw new Error('refresh boom');
    },
    shouldRefreshToken: async () => true,
  });
  (globalThis as any).fetch = async () => {
    fetchedAfterRefreshError += 1;
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      blob: async () => new Blob([new Uint8Array([1])], { type: 'application/json' }),
    };
  };
  // Refresh errors are swallowed; a usable token still proceeds, then non-image type is rejected.
  expect(await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content')).toBeUndefined();
  expect(fetchedAfterRefreshError).toBe(1);

  (globalThis as any).fetch = async () => ({
    ok: true,
    headers: { get: () => 'image/png' },
    blob: async () => new Blob([], { type: 'image/png' }),
  });
  expect(await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content')).toBeUndefined();

  (globalThis as any).fetch = async () => {
    throw new Error('network');
  };
  expect(await fetchAuthenticatedPreviewAsDataUrl('/_document/attachments/b1/content')).toBeUndefined();
});

test('downloadAttachmentFromUrl: empty and external href paths', async () => {
  expect(await downloadAttachmentFromUrl('')).toBe(false);
  expect(await downloadAttachmentFromUrl('   ')).toBe(false);

  const clicks: Array<{ href: string; download: string }> = [];
  const originalCreateElement = document.createElement.bind(document);
  document.createElement = ((tagName: string) => {
    const el = originalCreateElement(tagName);
    if (tagName.toLowerCase() === 'a') {
      el.click = () => {
        clicks.push({ href: el.getAttribute('href') || '', download: el.getAttribute('download') || '' });
      };
    }
    return el;
  }) as typeof document.createElement;
  try {
    expect(await downloadAttachmentFromUrl('https://cdn.example/file.bin', 'file.bin')).toBe(true);
    expect(clicks).toEqual([{ href: 'https://cdn.example/file.bin', download: 'file.bin' }]);
    expect(await downloadAttachmentFromUrl('https://cdn.example/file.bin')).toBe(true);
    expect(clicks[clicks.length - 1]?.download).toBe('');
  } finally {
    document.createElement = originalCreateElement;
  }
});

test('downloadAttachmentFromUrl: fetches internal binding and triggers blob download', async () => {
  setTokenProvider({
    getToken: async () => 'dl-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => false,
  });

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  (globalThis as any).fetch = async (input: RequestInfo, init?: RequestInit) => {
    expect(String(input)).toBe('/_document/attachments/b1/content');
    expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer dl-token');
    return {
      ok: true,
      headers: { get: () => 'image/png' },
      blob: async () => new Blob([png], { type: 'image/png' }),
    };
  };

  const clicks: Array<{ href: string; download: string }> = [];
  const originalCreateElement = document.createElement.bind(document);
  const originalCreateObjectURL = URL.createObjectURL.bind(URL);
  const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (() => 'blob:mock-url') as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
  document.createElement = ((tagName: string) => {
    const el = originalCreateElement(tagName);
    if (tagName.toLowerCase() === 'a') {
      el.click = () => {
        clicks.push({ href: el.getAttribute('href') || '', download: el.getAttribute('download') || '' });
      };
    }
    return el;
  }) as typeof document.createElement;

  try {
    expect(await downloadAttachmentFromUrl('/_document/attachments/b1/content?token=stale', 'photo.png')).toBe(true);
    expect(clicks).toEqual([{ href: 'blob:mock-url', download: 'photo.png' }]);
  } finally {
    document.createElement = originalCreateElement;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});
