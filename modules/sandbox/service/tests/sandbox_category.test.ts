// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import SandboxCategory from '@/sandbox/service/models/sandbox_category';

function uid(prefix: string): string {
  const token = `${Date.now()}${Math.random()}`.replace(/[^A-Za-z0-9]/g, '');
  return `${prefix}_${token}`.replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
}

async function expectRejected(fn: () => Promise<unknown>): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
}

test('SandboxCategory metadata sets parentField ParentId and injects ParentPath', () => {
  const meta = MetadataStorage.instance.getModelMetadata(SandboxCategory as any);
  expect(meta?.parentField).toBe('ParentId');
  expect(meta?.fields?.has('ParentPath')).toBe(true);
});

test('SandboxCategory rejects self-parent, missing parent, and cycles', async () => {
  const root = await SandboxCategory.Create(
    { Name: 'Root', Code: uid('rt'), IsActive: true } as any,
    ['Id'] as any,
  );
  const rootId = String((root as { Id?: string }).Id || '').trim();
  const child = await SandboxCategory.Create(
    { Name: 'Child', Code: uid('ch'), ParentId: rootId, IsActive: true } as any,
    ['Id'] as any,
  );
  const childId = String((child as { Id?: string }).Id || '').trim();

  try {
    await expectRejected(() => SandboxCategory.UpdateById(rootId, { ParentId: rootId } as any));
    await expectRejected(() =>
      SandboxCategory.UpdateById(rootId, { ParentId: 'missing-category-id' } as any),
    );
    await expectRejected(() => SandboxCategory.UpdateById(rootId, { ParentId: childId } as any));

    const descendants = await SandboxCategory.Search(['Id', 'child_of', rootId] as any, {
      fields: ['Id'],
    } as any);
    const ids = descendants.map((row: { Id?: string }) => String(row.Id || ''));
    expect(ids).toContain(rootId);
    expect(ids).toContain(childId);
  } finally {
    await SandboxCategory.DeleteById(childId).catch(() => undefined);
    await SandboxCategory.DeleteById(rootId).catch(() => undefined);
  }
});
