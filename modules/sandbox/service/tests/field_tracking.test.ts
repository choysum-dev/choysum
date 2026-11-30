// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import { createServiceByModel } from '@/core/service/rpc';
import type RecordEventModel from '@/audit/service/models/record_event';
import SandboxRecord from '@/sandbox/service/models/sandbox_record';

const TRACKED = ['NameChar', 'Title', 'Code', 'State', 'IsActive'] as const;

const RecordEvent = createServiceByModel<typeof RecordEventModel>('audit.RecordEvent');

function uid(prefix: string): string {
  const xid = (globalThis as { $choysum?: { xid?: { New?: () => string } } }).$choysum?.xid?.New?.();
  const token = typeof xid === 'string' && xid.trim() ? xid.trim() : `${Date.now()}${Math.random()}`;
  return `${prefix}_${token}`.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
}

test('sandbox.SandboxRecord tracks NameChar Title Code State IsActive', () => {
  const meta = MetadataStorage.instance.getModelMetadata(SandboxRecord as any);
  for (const name of TRACKED) {
    expect(meta?.fields?.get(name)?.tracking).toBe(true);
  }
  expect(meta?.fields?.get('Notes')?.tracking).not.toBe(true);
});

test('sandbox.SandboxRecord writes RecordEvent create/update/unlink', async () => {
  const code = uid('trk');
  const created = await SandboxRecord.Create(
    {
      NameChar: 'Track',
      Title: 'Before',
      Code: code,
      IsActive: true,
      Sequence: 10,
      State: 'draft',
      Progress: 'draft',
    } as any,
    ['Id'] as any
  );
  const resId = String((created as { Id?: string }).Id || '').trim();
  expect(resId).toBeTruthy();

  try {
    await SandboxRecord.UpdateById(resId, { Title: 'After', State: 'open', Progress: 'open' } as any);

    const rows = (await RecordEvent.SearchByRecord('sandbox.SandboxRecord', resId, [
      'Type',
      'FieldName',
      'OldValue',
      'NewValue',
      'ActorId',
      'ChangeSetId',
    ] as any)) as Array<{ Type?: string; FieldName?: string; ChangeSetId?: string }>;
    const types = rows.map(r => String(r.Type || ''));
    expect(types).toContain('create');
    expect(rows.some(r => String(r.Type) === 'update' && String(r.FieldName) === 'Title')).toBe(true);
    expect(rows.some(r => String(r.Type) === 'update' && String(r.FieldName) === 'State')).toBe(true);
    const updateSetIds = new Set(
      rows.filter(r => String(r.Type) === 'update').map(r => String(r.ChangeSetId || ''))
    );
    expect(updateSetIds.size).toBe(1);

    await SandboxRecord.DeleteById(resId);

    const afterDelete = (await RecordEvent.Search(
      {
        And: [
          ['Model', '=', 'sandbox.SandboxRecord'],
          ['ResId', '=', resId],
        ],
      } as any,
      { fields: ['Type'] as any }
    )) as Array<{ Type?: string }>;
    expect(afterDelete.some(r => String(r.Type) === 'unlink')).toBe(true);
  } catch (err) {
    try {
      await SandboxRecord.DeleteById(resId);
    } catch {
      // Best-effort cleanup when assertions fail before DeleteById.
    }
    throw err;
  }
});
