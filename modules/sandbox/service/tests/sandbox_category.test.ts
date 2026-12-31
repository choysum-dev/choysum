// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import SandboxCategory, {
  __setSandboxCategoryParentLockAttemptsForTest,
} from '@/sandbox/service/models/sandbox_category';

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

type CategoryGrpc = {
  unary: (service: string, method: string, request: Record<string, unknown>) => Promise<{ result?: unknown }>;
};

function categoryGrpc(): CategoryGrpc {
  const grpc = (globalThis as { $choysum?: { grpc?: CategoryGrpc } }).$choysum?.grpc;
  if (!grpc || typeof grpc.unary !== 'function') {
    throw new Error('missing $choysum.grpc.unary');
  }
  return grpc;
}

async function restartUnitTransaction(): Promise<void> {
  const restart = (globalThis as { $choysum?: { unit?: { restartTransaction?: () => unknown } } }).$choysum?.unit
    ?.restartTransaction;
  if (typeof restart !== 'function') {
    throw new Error('unit test transaction restart is unavailable');
  }
  await Promise.resolve(restart());
}

async function categoryUnary(method: string, request: Record<string, unknown>): Promise<unknown> {
  const resp = await categoryGrpc().unary('sandbox.SandboxCategory', method, request);
  return resp?.result;
}

function categoryId(row: unknown): string {
  return String((row as { Id?: string } | undefined)?.Id || '').trim();
}

function parentsAreAcyclic(rows: Array<{ Id?: string; ParentId?: unknown }>): boolean {
  const parentById = new Map<string, string>();
  for (const row of rows) {
    const id = String(row.Id || '').trim();
    if (!id) continue;
    parentById.set(id, normalizeParentId(row.ParentId));
  }
  for (const start of parentById.keys()) {
    const seen = new Set<string>();
    let cursor = start;
    while (cursor) {
      if (seen.has(cursor)) return false;
      seen.add(cursor);
      cursor = parentById.get(cursor) || '';
    }
  }
  return true;
}

test('SandboxCategory concurrent opposite parent rewrites cannot commit a cycle', async () => {
  // Suite ORM writes hold the SQLite writer lock; commit them so independent
  // gRPC transactions can race the parent rewrite.
  await restartUnitTransaction();

  const createdIds: string[] = [];
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const a = await categoryUnary('Create', {
        value: { Name: 'RaceA', Code: uid(`ra${attempt}`), IsActive: true },
        returnFields: ['Id'],
      });
      const b = await categoryUnary('Create', {
        value: { Name: 'RaceB', Code: uid(`rb${attempt}`), IsActive: true },
        returnFields: ['Id'],
      });
      const aId = categoryId(a);
      const bId = categoryId(b);
      expect(aId).toBeTruthy();
      expect(bId).toBeTruthy();
      createdIds.push(aId, bId);

      const rewrite = (id: string, parentId: string) => {
        const request =
          attempt === 1
            ? categoryUnary('Update', {
                condition: ['Id', '=', id],
                values: { ParentId: parentId },
                returnFields: ['Id', 'ParentId'],
              })
            : categoryUnary('UpdateById', {
                id,
                values: { ParentId: parentId },
                returnFields: ['Id', 'ParentId'],
              });
        return request.then(
          () => ({ ok: true as const, message: '' }),
          (err: { message?: string }) => ({
            ok: false as const,
            message: String(err?.message || err),
          }),
        );
      };

      const outcomes = await Promise.all([rewrite(aId, bId), rewrite(bId, aId)]);
      const rows = (await categoryUnary('Search', {
        condition: ['Id', 'in', [aId, bId]],
        options: { fields: ['Id', 'ParentId'] },
      })) as Array<{ Id?: string; ParentId?: unknown }>;

      expect(Array.isArray(rows)).toBe(true);
      expect(rows.length).toBe(2);
      expect(parentsAreAcyclic(rows)).toBe(true);

      const parentA = normalizeParentId(rows.find(row => String(row.Id || '') === aId)?.ParentId);
      const parentB = normalizeParentId(rows.find(row => String(row.Id || '') === bId)?.ParentId);
      expect(parentA === bId && parentB === aId).toBe(false);

      const successes = outcomes.filter(item => item.ok).length;
      expect(successes).toBe(1);
      const failed = outcomes.find(item => !item.ok);
      expect(String(failed?.message || '').toLowerCase()).toContain('cycle');
    }
  } finally {
    // A live child restricts parent delete, so clear ParentId before cleanup.
    for (const id of createdIds) {
      if (!id) continue;
      await categoryUnary('UpdateById', {
        id,
        values: { ParentId: null },
        returnFields: ['Id'],
      }).catch(() => undefined);
    }
    for (const id of createdIds) {
      if (!id) continue;
      await categoryUnary('DeleteById', { id }).catch(() => undefined);
    }
  }
});

function categoryDb(): {
  dialectName?: string;
  execute: (sql: string, params: string) => Promise<unknown>;
} {
  const db = (globalThis as { $choysum?: { db?: { dialectName?: string; execute?: (sql: string, params: string) => Promise<unknown> } } }).$choysum
    ?.db;
  if (typeof db?.execute !== 'function') {
    throw new Error('sandbox category tests need $choysum.db.execute');
  }
  return db as { dialectName?: string; execute: (sql: string, params: string) => Promise<unknown> };
}

function sqlPlaceholders(count: number): string[] {
  const dialect = String(categoryDb().dialectName || 'sqlite').toLowerCase();
  if (dialect === 'postgres' || dialect === 'postgresql') {
    return Array.from({ length: count }, (_, index) => `$${index + 1}`);
  }
  return Array.from({ length: count }, () => '?');
}

async function execCategorySql(sql: string, params: unknown[]): Promise<void> {
  await categoryDb().execute(sql, JSON.stringify(params));
}

test('SandboxCategory parent writes follow xml_id anchor after ROOT code rename', async () => {
  const roots = await SandboxCategory.Search(['Code', '=', 'ROOT'] as any, {
    fields: ['Id', 'Code'],
    withDeleted: true,
    limit: 1,
  } as any);
  const rootId = String((roots[0] as { Id?: string } | undefined)?.Id || '').trim();
  expect(rootId).toBeTruthy();
  const renamed = uid('rx');
  await SandboxCategory.UpdateById(rootId, { Code: renamed } as any);

  const parent = await SandboxCategory.Create(
    { Name: 'XmlParent', Code: uid('xp'), IsActive: true } as any,
    ['Id'] as any,
  );
  const parentId = String((parent as { Id?: string }).Id || '').trim();
  let childId = '';
  try {
    const child = await SandboxCategory.Create(
      { Name: 'XmlChild', Code: uid('xc'), ParentId: parentId, IsActive: true } as any,
      ['Id', 'ParentId'] as any,
    );
    childId = String((child as { Id?: string }).Id || '').trim();
    expect(normalizeParentId((child as { ParentId?: unknown }).ParentId)).toBe(parentId);
  } finally {
    if (childId) await SandboxCategory.DeleteById(childId).catch(() => undefined);
    await SandboxCategory.DeleteById(parentId).catch(() => undefined);
    await SandboxCategory.UpdateById(rootId, { Code: 'ROOT' } as any).catch(() => undefined);
  }
});

test('SandboxCategory parent writes fail when the xml_id lock anchor is missing', async () => {
  const parent = await SandboxCategory.Create(
    { Name: 'MissParent', Code: uid('mp'), IsActive: true } as any,
    ['Id'] as any,
  );
  const parentId = String((parent as { Id?: string }).Id || '').trim();
  const placeholders = sqlPlaceholders(2);
  await restartUnitTransaction();
  try {
    await execCategorySql(
      `UPDATE meta_model_data SET name = ${placeholders[0]} WHERE module = ${placeholders[1]} AND name = 'category_root'`,
      ['category_root_hidden', 'sandbox'],
    );
    await expectRejected(
      () =>
        SandboxCategory.Create(
          { Name: 'MissChild', Code: uid('mc'), ParentId: parentId, IsActive: true } as any,
          ['Id'] as any,
        ),
      'anchor is missing',
    );
  } finally {
    await execCategorySql(
      `UPDATE meta_model_data SET name = ${placeholders[0]} WHERE module = ${placeholders[1]} AND name = 'category_root_hidden'`,
      ['category_root', 'sandbox'],
    ).catch(() => undefined);
    await SandboxCategory.DeleteById(parentId).catch(() => undefined);
  }
});

test('SandboxCategory parent writes fail when the xml_id lock row is missing', async () => {
  const parent = await SandboxCategory.Create(
    { Name: 'GoneParent', Code: uid('gp'), IsActive: true } as any,
    ['Id'] as any,
  );
  const parentId = String((parent as { Id?: string }).Id || '').trim();
  const roots = await SandboxCategory.Search(['Code', '=', 'ROOT'] as any, {
    fields: ['Id'],
    withDeleted: true,
    limit: 1,
  } as any);
  const rootId = String((roots[0] as { Id?: string } | undefined)?.Id || '').trim();
  expect(rootId).toBeTruthy();
  const placeholders = sqlPlaceholders(2);
  await restartUnitTransaction();
  try {
    await execCategorySql(
      `UPDATE meta_model_data SET res_id = ${placeholders[0]} WHERE module = ${placeholders[1]} AND name = 'category_root'`,
      ['missingroot000000001', 'sandbox'],
    );
    await expectRejected(
      () =>
        SandboxCategory.Create(
          { Name: 'GoneChild', Code: uid('gc'), ParentId: parentId, IsActive: true } as any,
          ['Id'] as any,
        ),
      'anchor is missing',
    );
  } finally {
    await execCategorySql(
      `UPDATE meta_model_data SET res_id = ${placeholders[0]} WHERE module = ${placeholders[1]} AND name = 'category_root'`,
      [rootId, 'sandbox'],
    ).catch(() => undefined);
    await SandboxCategory.DeleteById(parentId).catch(() => undefined);
  }
});

test('SandboxCategory parent writes fail when the lock set cannot stabilize', async () => {
  const parent = await SandboxCategory.Create(
    { Name: 'UnstableParent', Code: uid('up'), IsActive: true } as any,
    ['Id'] as any,
  );
  const parentId = String((parent as { Id?: string }).Id || '').trim();
  __setSandboxCategoryParentLockAttemptsForTest(0);
  try {
    await expectRejected(
      () =>
        SandboxCategory.Create(
          { Name: 'UnstableChild', Code: uid('uc'), ParentId: parentId, IsActive: true } as any,
          ['Id'] as any,
        ),
      'could not be stabilized',
    );
  } finally {
    __setSandboxCategoryParentLockAttemptsForTest(null);
    await SandboxCategory.DeleteById(parentId).catch(() => undefined);
  }
});
