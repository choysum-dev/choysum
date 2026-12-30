// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { __decodeBinaryImageFieldsForTest, __enrichBinaryImageDescriptorsForTest } from './executor';
import { setTokenProvider } from '@/core/web/rpc';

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
});

test('query executor binary/image descriptor decode > decodes binding-id strings into attachment descriptors', () => {
  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Avatar: { type: 'binary' },
      Cover: { type: 'image' },
      Name: { type: 'varchar' },
    } },
  } as any;

  const rows = [
    {
      Id: 'RID-100',
      Avatar: 'bind-avatar',
      Cover: 'bind-cover',
      Name: 'Asset A',
    },
  ];

  __decodeBinaryImageFieldsForTest(store, rows);

  expect(rows[0]?.Avatar).toEqual({
    kind: 'attachment',
    fieldType: 'binary',
    fieldName: 'Avatar',
    attachmentId: 'bind-avatar',
    ownerModel: 'demo.Asset',
    ownerRecordId: 'RID-100',
  });
  expect(rows[0]?.Cover).toEqual({
    kind: 'attachment',
    fieldType: 'image',
    fieldName: 'Cover',
    attachmentId: 'bind-cover',
    ownerModel: 'demo.Asset',
    ownerRecordId: 'RID-100',
  });
  expect(rows[0]?.Name).toBe('Asset A');
});

test('query executor binary/image descriptor decode > normalizes object payload into descriptor while preserving metadata fields', () => {
  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Avatar: { type: 'binary' },
    } },
  } as any;

  const rows = [
    {
      Id: 'rid-obj',
      Avatar: {
        attachmentId: 'bind-obj',
        fileName: 'avatar.png',
        displayName: 'Avatar PNG',
        previewUrl: 'https://example.com/p.png',
      },
    },
  ];

  __decodeBinaryImageFieldsForTest(store, rows);

  expect(rows[0]?.Avatar).toEqual({
    kind: 'attachment',
    fieldType: 'binary',
    fieldName: 'Avatar',
    attachmentId: 'bind-obj',
    ownerModel: 'demo.Asset',
    ownerRecordId: 'rid-obj',
    fileName: 'avatar.png',
    displayName: 'Avatar PNG',
    previewUrl: 'https://example.com/p.png',
  });
});

test('query executor binary/image descriptor decode > enriches descriptors by calling document.Attachment.BatchDescribe', async () => {
  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Avatar: { type: 'binary' },
      Cover: { type: 'image' },
    } },
  } as any;

  const rows = [
    {
      Id: 'RID-200',
      Avatar: 'bind-avatar',
      Cover: 'bind-cover',
    },
  ];

  __decodeBinaryImageFieldsForTest(store, rows);

  await __enrichBinaryImageDescriptorsForTest(store, rows, {
    createModelStore: (modelName: string) => {
      if (modelName === 'document.Attachment') {
        return {
          BatchDescribe: async () => ({
            Items: [
              {
                AttachmentId: 'bind-avatar',
                Descriptor: {
                  FileName: 'avatar.png',
                  MimeType: 'image/png',
                  DownloadUrl: '/_document/attachments/bind-avatar/content',
                },
                DisplayName: 'Avatar Binding',
              },
              {
                AttachmentId: 'bind-cover',
                Descriptor: {
                  FileName: 'cover.jpg',
                  MimeType: 'image/jpeg',
                  DownloadUrl: '/_document/attachments/bind-cover/content',
                  SizeBytes: 2048,
                },
                DisplayName: 'Cover Binding',
              },
            ],
          }),
        } as any;
      }

      throw new Error(`unexpected model: ${modelName}`);
    },
  } as any);

  expect(rows[0]?.Avatar).toMatchObject({
    attachmentId: 'bind-avatar',
    fileName: 'avatar.png',
    displayName: 'Avatar Binding',
    previewUrl: '/_document/attachments/bind-avatar/content',
    mimeType: 'image/png',
  });
  expect(rows[0]?.Cover).toMatchObject({
    attachmentId: 'bind-cover',
    displayName: 'Cover Binding',
    previewUrl: '/_document/attachments/bind-cover/content',
    mimeType: 'image/jpeg',
    sizeBytes: 2048,
  });
});

test('query executor binary/image descriptor decode > appends query token for internal document binding preview url', async () => {
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => true,
  });

  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Cover: { type: 'image' },
    } },
  } as any;

  const rows = [
    {
      Id: 'RID-300',
      Cover: 'bind-cover',
    },
  ];

  __decodeBinaryImageFieldsForTest(store, rows);

  await __enrichBinaryImageDescriptorsForTest(store, rows, {
    createModelStore: (modelName: string) => {
      if (modelName === 'document.Attachment') {
        return {
          BatchDescribe: async () => ({
            Items: [
              {
                AttachmentId: 'bind-cover',
                Descriptor: {
                  FileName: 'cover.jpg',
                  MimeType: 'image/jpeg',
                  DownloadUrl: '/_document/attachments/bind-cover/content',
                },
                DisplayName: 'Cover Binding',
              },
            ],
          }),
        } as any;
      }

      throw new Error(`unexpected model: ${modelName}`);
    },
  } as any);

  expect(rows[0]?.Cover).toMatchObject({
    attachmentId: 'bind-cover',
    previewUrl: '/_document/attachments/bind-cover/content?token=preview-token',
  });
});

test('query executor binary/image descriptor decode > appends tokens for same-origin absolute content urls', async () => {
  const previousLocation = globalThis.location;
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { origin: 'https://app.example', href: 'https://app.example/web/' },
  });
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => true,
  });

  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Cover: { type: 'image' },
    } },
  } as any;
  const rows = [{ Id: 'RID-ABS', Cover: 'bind-cover' }];
  __decodeBinaryImageFieldsForTest(store, rows);

  try {
    await __enrichBinaryImageDescriptorsForTest(store, rows, {
      createModelStore: (modelName: string) => {
        if (modelName === 'document.Attachment') {
          return {
            BatchDescribe: async () => ({
              Items: [
                {
                  AttachmentId: 'bind-cover',
                  Descriptor: {
                    FileName: 'cover.jpg',
                    MimeType: 'image/jpeg',
                    DownloadUrl: 'https://app.example/_document/attachments/bind-cover/content',
                  },
                  DisplayName: 'Cover Binding',
                },
              ],
            }),
          } as any;
        }
        throw new Error(`unexpected model: ${modelName}`);
      },
    } as any);
    expect(String((rows[0] as any)?.Cover?.previewUrl || '')).toContain('token=preview-token');
  } finally {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: previousLocation });
    resetTokenProvider();
  }
});

test('query executor binary/image descriptor decode > keeps decoded descriptors when BatchDescribe fails', async () => {
  const warnCalls: unknown[][] = [];
  const originalWarn = console.warn;
  (console as any).warn = (...args: unknown[]) => warnCalls.push(args);

  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Avatar: { type: 'binary' },
    } },
  } as any;
  const rows = [{ Id: 'RID-WARN', Avatar: 'bind-avatar' }];
  __decodeBinaryImageFieldsForTest(store, rows);

  try {
    await __enrichBinaryImageDescriptorsForTest(store, rows, {
      createModelStore: (modelName: string) => {
        if (modelName === 'document.Attachment') {
          return {
            BatchDescribe: async () => {
              throw new Error('describe failed');
            },
          } as any;
        }
        throw new Error(`unexpected model: ${modelName}`);
      },
    } as any);
    expect(warnCalls.some(args => String(args[0] || '').includes('document.Attachment.BatchDescribe'))).toBe(true);
    expect(rows[0]?.Avatar).toMatchObject({ attachmentId: 'bind-avatar' });
  } finally {
    console.warn = originalWarn;
  }
});

test('query executor binary/image descriptor decode > skips enrichment when Attachment store is unavailable', async () => {
  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Avatar: { type: 'image' },
    } },
  } as any;

  const rows = [{ Id: 'RID-soft', Avatar: 'bind-avatar' }];
  __decodeBinaryImageFieldsForTest(store, rows);

  await __enrichBinaryImageDescriptorsForTest(store, rows, {
    createModelStore: () => {
      throw new Error("Store factory for model 'document.Attachment' not found");
    },
  } as any);

  expect(rows[0]?.Avatar).toMatchObject({
    attachmentId: 'bind-avatar',
  });
});

test('query executor binary/image descriptor enrich > retokens existing preview and download urls', async () => {
  setTokenProvider({
    getToken: async () => 'preview-token',
    refreshToken: async () => true,
    shouldRefreshToken: async () => true,
  });
  const store = {
    fullModelName: 'demo.Asset',
    metadata: { fields: {
      Cover: { type: 'image' },
    } },
  } as any;
  const rows = [
    {
      Id: 'RID-urls',
      Cover: {
        attachmentId: 'bind-cover',
        previewUrl: '/_document/attachments/bind-cover/content',
        downloadUrl: '/_document/attachments/bind-cover/content',
      },
    },
  ];
  __decodeBinaryImageFieldsForTest(store, rows);
  await __enrichBinaryImageDescriptorsForTest(store, rows, {
    createModelStore: (modelName: string) => {
      if (modelName === 'document.Attachment') {
        return {
          BatchDescribe: async () => ({
            Items: [
              {
                AttachmentId: 'bind-cover',
                Descriptor: {
                  FileName: 'cover.jpg',
                  MimeType: 'image/jpeg',
                  DownloadUrl: '/_document/attachments/bind-cover/content',
                },
              },
            ],
          }),
        } as any;
      }
      throw new Error(`unexpected model: ${modelName}`);
    },
  } as any);
  expect(String((rows[0] as any)?.Cover?.previewUrl || '')).toContain('token=preview-token');
  expect(String((rows[0] as any)?.Cover?.downloadUrl || '')).toContain('token=preview-token');
});

