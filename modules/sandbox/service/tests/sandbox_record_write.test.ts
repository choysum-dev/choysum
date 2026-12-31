// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import SandboxLine from '@/sandbox/service/models/sandbox_line';
import SandboxRecord from '@/sandbox/service/models/sandbox_record';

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

async function createRecord(extra: Record<string, unknown> = {}) {
  const created = await SandboxRecord.Create(
    {
      NameChar: 'Write',
      Title: 'Write path',
      Code: uid('wr'),
      IsActive: true,
      Sequence: 10,
      State: 'draft',
      Progress: 'draft',
      IntValue: 1,
      ...extra,
    } as any,
    ['Id', 'State', 'Progress', 'IntValue'] as any,
  );
  return String((created as { Id?: string }).Id || '').trim();
}

test('SandboxRecord Create/Update rejects negative IntValue', async () => {
  await expectRejected(
    () =>
      SandboxRecord.Create({
        NameChar: 'Neg',
        Title: 'Neg',
        Code: uid('neg'),
        State: 'draft',
        Progress: 'draft',
        IntValue: -1,
      } as any),
    'zero or positive',
  );

  const id = await createRecord();
  try {
    await expectRejected(() => SandboxRecord.UpdateById(id, { IntValue: -4 } as any), 'zero or positive');
  } finally {
    await SandboxRecord.DeleteById(id);
  }
});

test('SandboxRecord DefaultGet copies State into omitted or empty Progress', async () => {
  const omitted = await SandboxRecord.DefaultGet({ State: 'open' } as any);
  expect(String((omitted as { Progress?: string }).Progress)).toBe('open');

  const empty = await SandboxRecord.DefaultGet({ State: 'done', Progress: '' } as any);
  expect(String((empty as { Progress?: string }).Progress)).toBe('done');

  const explicitNull = await SandboxRecord.DefaultGet({ State: 'open', Progress: null } as any);
  expect(String((explicitNull as { Progress?: string }).Progress)).toBe('open');

  const explicitUndefined = await SandboxRecord.DefaultGet({ State: 'done', Progress: undefined } as any);
  expect(String((explicitUndefined as { Progress?: string }).Progress)).toBe('done');

  const kept = await SandboxRecord.DefaultGet({ State: 'open', Progress: 'draft' } as any);
  expect(String((kept as { Progress?: string }).Progress)).toBe('draft');
});

test('SandboxRecord Create with only State copies Progress; explicit mismatch is rejected', async () => {
  const created = await SandboxRecord.Create(
    {
      NameChar: 'StateOnly',
      Title: 'State only',
      Code: uid('st'),
      IsActive: true,
      Sequence: 10,
      State: 'open',
      IntValue: 1,
    } as any,
    ['Id', 'State', 'Progress'] as any,
  );
  const id = String((created as { Id?: string }).Id || '').trim();
  try {
    expect((created as { State?: string }).State).toBe('open');
    expect((created as { Progress?: string }).Progress).toBe('open');
    await expectRejected(
      () =>
        SandboxRecord.Create(
          {
            NameChar: 'Mismatch',
            Title: 'Mismatch',
            Code: uid('mm'),
            State: 'open',
            Progress: 'draft',
            IntValue: 1,
          } as any,
        ),
      'Progress must match State',
    );
  } finally {
    await SandboxRecord.DeleteById(id);
  }
});

test('SandboxRecord UpdateById State-only copies Progress; mismatch is rejected', async () => {
  const id = await createRecord();
  try {
    await SandboxRecord.UpdateById(id, { State: 'open' } as any);
    const synced = await SandboxRecord.Browse(id, ['State', 'Progress']);
    expect(synced.State).toBe('open');
    expect(synced.Progress).toBe('open');

    await expectRejected(
      () => SandboxRecord.UpdateById(id, { State: 'done', Progress: 'open' } as any),
      'Progress must match State',
    );
    await expectRejected(
      () => SandboxRecord.UpdateById(id, { Progress: 'draft' } as any),
      'Progress must match State',
    );
  } finally {
    await SandboxRecord.DeleteById(id);
  }
});

test('SandboxRecord RestoreById only restores a soft-deleted row', async () => {
  const id = await createRecord();
  try {
    expect(await SandboxRecord.RestoreById(id)).toBe(0);
    await SandboxRecord.DeleteById(id);
    const live = await SandboxRecord.Search(['Id', '=', id] as any, { fields: ['Id'], limit: 1 } as any);
    expect(live.length).toBe(0);
    expect(await SandboxRecord.RestoreById(id)).toBe(1);
    const restored = await SandboxRecord.Browse(id, ['Id', 'Code']);
    expect(String(restored.Id)).toBe(id);
  } finally {
    await SandboxRecord.DeleteById(id).catch(() => undefined);
  }
});

test('SandboxLine Create/Update clamps Quantity into 1…999', async () => {
  const recordId = await createRecord();
  let lowId = '';
  let highId = '';
  try {
    const low = await SandboxLine.Create(
      { RecordId: recordId, Name: 'Low', Quantity: 0, State: 'todo', Sequence: 10 } as any,
      ['Id', 'Quantity'] as any,
    );
    lowId = String((low as { Id?: string }).Id || '').trim();
    expect(Number((low as { Quantity?: number }).Quantity)).toBe(1);

    const high = await SandboxLine.Create(
      { RecordId: recordId, Name: 'High', Quantity: 1000, State: 'todo', Sequence: 20 } as any,
      ['Id', 'Quantity'] as any,
    );
    highId = String((high as { Id?: string }).Id || '').trim();
    expect(Number((high as { Quantity?: number }).Quantity)).toBe(999);

    await SandboxLine.UpdateById(lowId, { Quantity: 0 } as any);
    const clamped = await SandboxLine.Browse(lowId, ['Quantity']);
    expect(Number(clamped.Quantity)).toBe(1);

    await expectRejected(
      () => SandboxLine.UpdateById(lowId, { Quantity: Number.NaN } as any),
      'integer',
    );
  } finally {
    if (lowId) await SandboxLine.DeleteById(lowId).catch(() => undefined);
    if (highId) await SandboxLine.DeleteById(highId).catch(() => undefined);
    await SandboxRecord.DeleteById(recordId);
  }
});
