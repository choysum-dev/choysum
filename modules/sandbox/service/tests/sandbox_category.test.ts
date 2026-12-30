// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import SandboxCategory from '@/sandbox/service/models/sandbox_category';

function uid(prefix: string): string {
  const token = `${Date.now()}${Math.random()}`.replace(/[^A-Za-z0-9]/g, '');
  return `${prefix}_${token}`.replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
}

async function expectRejected(fn: () => Promise<unknown>, messagePart: string): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  const err = caught as { code?: string; message?: string; metadata?: Record<string, string> };
  expect(String(err.message || '').toLowerCase()).toContain(messagePart.toLowerCase());
  const cause = String(err.metadata?.causeCode || '');
  const code = String(err.code || '');
  if (cause) {
    expect(cause).toBe('INVALID_ARGUMENT');
  } else if (code) {
    expect(code === 'INVALID_ARGUMENT' || code === 'validation_failed').toBe(true);
  }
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
    await expectRejected(
      () => SandboxCategory.UpdateById(rootId, { ParentId: rootId } as any),
      'own parent',
    );
    await expectRejected(
      () => SandboxCategory.UpdateById(rootId, { ParentId: 'missing-category-id' } as any),
      'not found',
    );
    await expectRejected(
      () => SandboxCategory.UpdateById(rootId, { ParentId: childId } as any),
      'cycle',
    );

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

test('SandboxCategory cycle check walks soft-deleted ancestors', async () => {
  const b = await SandboxCategory.Create(
    { Name: 'B', Code: uid('cb'), IsActive: true } as any,
    ['Id'] as any,
  );
  const bId = String((b as { Id?: string }).Id || '').trim();
  const s = await SandboxCategory.Create(
    { Name: 'S', Code: uid('cs'), ParentId: bId, IsActive: true } as any,
    ['Id'] as any,
  );
  const sId = String((s as { Id?: string }).Id || '').trim();
  const a = await SandboxCategory.Create(
    { Name: 'A', Code: uid('ca'), ParentId: sId, IsActive: true } as any,
    ['Id'] as any,
  );
  const aId = String((a as { Id?: string }).Id || '').trim();

  try {
    // Parent delete is restricted while a live child still points at S.
    await SandboxCategory.DeleteById(aId);
    await SandboxCategory.DeleteById(sId);
    expect(await SandboxCategory.RestoreById(aId)).toBe(1);
    await expectRejected(() => SandboxCategory.UpdateById(bId, { ParentId: aId } as any), 'cycle');
  } finally {
    await SandboxCategory.RestoreById(sId).catch(() => undefined);
    await SandboxCategory.DeleteById(aId).catch(() => undefined);
    await SandboxCategory.DeleteById(sId).catch(() => undefined);
    await SandboxCategory.DeleteById(bId).catch(() => undefined);
  }
});

test('SandboxCategory parent writes lock CreateMany, Update, and UpdateById', async () => {
  const root = await SandboxCategory.Create(
    { Name: 'LockRoot', Code: uid('lr'), IsActive: true } as any,
    ['Id'] as any,
  );
  const rootId = String((root as { Id?: string }).Id || '').trim();
  const created = await SandboxCategory.CreateMany(
    [
      { Name: 'LockA', Code: uid('la'), ParentId: rootId, IsActive: true },
      { Name: 'LockB', Code: uid('lb'), IsActive: true },
    ] as any,
    ['Id', 'ParentId'] as any,
  );
  const aId = String((created[0] as { Id?: string }).Id || '').trim();
  const bId = String((created[1] as { Id?: string }).Id || '').trim();

  try {
    expect(normalizeParentId((created[0] as { ParentId?: unknown }).ParentId)).toBe(rootId);
    await SandboxCategory.Update(['Id', '=', bId] as any, { ParentId: rootId } as any);
    const moved = await SandboxCategory.Browse(bId, ['ParentId'] as any);
    expect(normalizeParentId((moved as { ParentId?: unknown }).ParentId)).toBe(rootId);

    await SandboxCategory.UpdateById(bId, { Name: 'LockB2' } as any);
    const renamed = await SandboxCategory.Browse(bId, ['Name', 'ParentId'] as any);
    expect(String((renamed as { Name?: string }).Name || '')).toBe('LockB2');

    await SandboxCategory.Update(['Id', '=', bId] as any, { Name: 'LockB3' } as any);
    await SandboxCategory.UpdateById(bId, { ParentId: null } as any);
    const rooted = await SandboxCategory.Browse(bId, ['ParentId'] as any);
    expect(normalizeParentId((rooted as { ParentId?: unknown }).ParentId)).toBe('');

    await expectRejected(
      () => SandboxCategory.Update(['Id', '=', rootId] as any, { ParentId: aId } as any),
      'cycle',
    );
  } finally {
    await SandboxCategory.DeleteById(aId).catch(() => undefined);
    await SandboxCategory.DeleteById(bId).catch(() => undefined);
    await SandboxCategory.DeleteById(rootId).catch(() => undefined);
  }
});

function normalizeParentId(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'object') return String((value as { Id?: unknown }).Id || '').trim();
  return String(value).trim();
}
