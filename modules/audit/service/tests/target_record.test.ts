// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  __setRecordEventTargetAuthForTest,
  __setRecordEventTargetDialForTest,
  assertTargetRecordReadable,
  resolveTargetDisplayName,
} from '../target_record';
import { AuditErrCode, isAuditError } from '../error';

function resetSeams(): void {
  __setRecordEventTargetAuthForTest(undefined);
  __setRecordEventTargetDialForTest(undefined);
}

async function withSeams<T>(fn: () => Promise<T>): Promise<T> {
  resetSeams();
  try {
    return await fn();
  } finally {
    resetSeams();
  }
}

test('audit target_record: denies when the test override is null', async () => {
  await withSeams(async () => {
    __setRecordEventTargetAuthForTest(null);
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: allows when the test override succeeds', async () => {
  await withSeams(async () => {
    __setRecordEventTargetAuthForTest(async () => undefined);
    await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
  });
});

test('audit target_record: denies when dial Search is missing', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(((_name: string) => ({})) as any);
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect(isAuditError(err)).toBe(true);
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: allows when dial Search finds the record', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [{ Id: 'r1' }],
        }) as any
    );
    await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
  });
});

test('audit target_record: denies when dial Search returns no rows', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [],
        }) as any
    );
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: maps dial Search failures (including permission-shaped) to domain permission denied', async () => {
  await withSeams(async () => {
    const denied = { code: AuditErrCode.PERMISSION_DENIED, message: 'blocked' };
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => {
            throw denied;
          },
        }) as any
    );
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect(isAuditError(err)).toBe(true);
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
    expect((err as any).message).toBe('denied');
  });
});

test('audit target_record: maps other dial failures to permission denied', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => {
            throw new Error('boom');
          },
        }) as any
    );
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: denies when dial Search returns a non-array payload', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => ({ Id: 'r1' }),
        }) as any
    );
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: denies when dial returns a null service', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(() => null as any);
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: falls back to live dial when dial override is unset', async () => {
  await withSeams(async () => {
    // Both seams stay undefined so dialFn resolves via `targetRecordDialOverride || dial`.
    let err: unknown;
    try {
      await assertTargetRecordReadable('base.UoM', 'r1', 'denied');
    } catch (e) {
      err = e;
    }
    expect((err as any).code).toBe(AuditErrCode.PERMISSION_DENIED);
  });
});

test('audit target_record: resolveTargetDisplayName returns dial DisplayName', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [{ Id: 'r1', DisplayName: 'Acme Widget' }],
        }) as any
    );
    expect(await resolveTargetDisplayName('base.UoM', 'r1')).toBe('Acme Widget');
  });
});

test('audit target_record: resolveTargetDisplayName returns null on miss / blank / dial failure', async () => {
  await withSeams(async () => {
    expect(await resolveTargetDisplayName('', 'r1')).toBeNull();
    expect(await resolveTargetDisplayName('base.UoM', '  ')).toBeNull();

    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [{ Id: 'r1', DisplayName: '  ' }],
        }) as any
    );
    expect(await resolveTargetDisplayName('base.UoM', 'r1')).toBeNull();

    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [],
        }) as any
    );
    expect(await resolveTargetDisplayName('base.UoM', 'r1')).toBeNull();

    __setRecordEventTargetDialForTest(() => null as any);
    expect(await resolveTargetDisplayName('base.UoM', 'r1')).toBeNull();

    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => {
            throw new Error('boom');
          },
        }) as any
    );
    expect(await resolveTargetDisplayName('base.UoM', 'r1')).toBeNull();
  });
});
