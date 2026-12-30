// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { setTokenProvider } from '@/core/web/rpc';
import { execute } from './executor';
import { registerFieldPath, unregisterFieldPath } from './utils/registry/field';

function resetTokenProvider() {
  setTokenProvider({
    getToken: async () => null,
    refreshToken: async () => false,
    shouldRefreshToken: async () => false,
  });
}

describe('query executor browse attachment descriptor regression', () => {
  beforeEach(() => {
    resetTokenProvider();
  });

  afterEach(() => {
    resetTokenProvider();
  });

  test('browse path decodes and enriches image descriptor from binding id', async () => {
    const createModelStore = (modelName: string) => {
      if (modelName === 'base.Company') {
        return {
          Search: async () => [
            {
              Id: 'C1',
              DisplayName: 'Main Company',
            },
          ],
        } as any;
      }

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
                DisplayName: 'avatar.png',
              },
            ],
          }),
        } as any;
      }

      throw new Error(`unexpected model: ${modelName}`);
    };

    const store = {
      storeId: 'auth.User',
      fullModelName: 'auth.User',
      metadata: { fields: {
        Avatar: { type: 'image' },
        CompanyId: { type: 'ManyToOneId', relationModel: 'base.Company' },
      } },
      Browse: async () => ({
        Id: 'USR-1',
        Avatar: 'bind-avatar',
        CompanyId: 'C1',
      }),
    } as any;

    registerFieldPath(store.storeId, 'CompanyId.DisplayName', { companion: true });
    let snapshot: Awaited<ReturnType<typeof execute>>;
    try {
      snapshot = await execute(
        {
          main: {
            kind: 'browse',
            params: { id: 'USR-1' },
            hash: 'browse-hash',
          },
          auxiliary: [],
        } as any,
        store,
        undefined,
        { createModelStore }
      );
    } finally {
      unregisterFieldPath(store.storeId, 'CompanyId.DisplayName');
    }

    const row = snapshot.rows[0] as any;
    expect(row?.payload?.CompanyId).toEqual({
      Id: 'C1',
      DisplayName: 'Main Company',
    });
    expect(row?.payload?.Avatar).toMatchObject({
      kind: 'attachment',
      fieldType: 'image',
      fieldName: 'Avatar',
      attachmentId: 'bind-avatar',
      ownerModel: 'auth.User',
      ownerRecordId: 'USR-1',
      fileName: 'avatar.png',
      displayName: 'avatar.png',
      previewUrl: '/_document/attachments/bind-avatar/content',
    });
  });

  test('browse path decodes and enriches binary descriptor without preview for non-image mime', async () => {
    const createModelStore = (modelName: string) => {
      if (modelName === 'document.Attachment') {
        return {
          BatchDescribe: async () => ({
            Items: [
              {
                AttachmentId: 'bind-doc',
                Descriptor: {
                  FileName: 'manual.pdf',
                  MimeType: 'application/pdf',
                  DownloadUrl: '/_document/attachments/bind-doc/content',
                },
                DisplayName: 'manual.pdf',
              },
            ],
          }),
        } as any;
      }

      throw new Error(`unexpected model: ${modelName}`);
    };

    const store = {
      storeId: 'auth.User',
      fullModelName: 'auth.User',
      metadata: { fields: {
        IdentityDoc: { type: 'binary' },
      } },
      Browse: async () => ({
        Id: 'USR-9',
        IdentityDoc: 'bind-doc',
      }),
    } as any;

    const snapshot = await execute(
      {
        main: {
          kind: 'browse',
          params: { id: 'USR-9' },
          hash: 'browse-binary-hash',
        },
        auxiliary: [],
      } as any,
      store,
      undefined,
      { createModelStore }
    );

    const row = snapshot.rows[0] as any;
    expect(row?.payload?.IdentityDoc).toMatchObject({
      kind: 'attachment',
      fieldType: 'binary',
      fieldName: 'IdentityDoc',
      attachmentId: 'bind-doc',
      ownerModel: 'auth.User',
      ownerRecordId: 'USR-9',
      fileName: 'manual.pdf',
      displayName: 'manual.pdf',
      downloadUrl: '/_document/attachments/bind-doc/content',
    });
    expect(row?.payload?.IdentityDoc?.previewUrl).toBeUndefined();
  });

  test('browse path normalizes relation projection payloads', async () => {
    const store = {
      storeId: 'auth.User',
      fullModelName: 'auth.User',
      metadata: { fields: {
        Username: { type: 'varchar' },
      } },
      Browse: async () => ({
        Id: 'USR-2',
        Username: 'alice',
        $rel$_manager_id: JSON.stringify({
          id: 'M-1',
          display_name: 'Manager A',
        }),
      }),
    } as any;

    const snapshot = await execute(
      {
        main: {
          kind: 'browse',
          params: { id: 'USR-2' },
          hash: 'browse-rel-hash',
        },
        auxiliary: [],
      } as any,
      store
    );

    const row = snapshot.rows[0] as any;
    expect(row?.payload?.ManagerId).toEqual({
      Id: 'M-1',
      DisplayName: 'Manager A',
    });
  });
});
