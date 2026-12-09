// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  __setRecordEventTargetAuthForTest,
  __setRecordEventTargetDialForTest,
  __setTargetDenyReadFieldsForTest,
  assertTargetRecordReadable,
  normalizeTargetLabel,
  pickTargetLabel,
  resolveTargetDisplayName,
  resolveTargetLabelFields,
  clearTargetDisplayNameHint,
  peekTargetDisplayNameHint,
  stashTargetDisplayNameHint,
} from '../target_record';
import { AuditErrCode, isAuditError } from '../error';

function resetSeams(): void {
  __setRecordEventTargetAuthForTest(undefined);
  __setRecordEventTargetDialForTest(undefined);
  __setTargetDenyReadFieldsForTest(undefined);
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

test('audit target_record: normalizeTargetLabel / pickTargetLabel skip id-only DisplayName', () => {
  expect(normalizeTargetLabel(null)).toBe('');
  expect(normalizeTargetLabel({ zh_CN: '中文名', en_US: 'EN' })).toBe('中文名');
  expect(normalizeTargetLabel({ en_US: 'EN only' })).toBe('EN only');
  expect(pickTargetLabel({ DisplayName: 'r1', Title: 'Human Title' }, 'r1')).toBe('Human Title');
  expect(pickTargetLabel({ DisplayName: 'r1', NameChar: 'Virt Lines' }, 'r1')).toBe('Virt Lines');
  expect(pickTargetLabel({ DisplayName: 'r1' }, 'r1')).toBeNull();
  expect(pickTargetLabel({ DisplayName: 'Nice' }, 'r1')).toBe('Nice');
});

test('audit target_record: resolveTargetDisplayName prefers stashed hint over dial', async () => {
  await withSeams(async () => {
    stashTargetDisplayNameHint('sandbox.SandboxRecord', 'r1', '示例记录 08');
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => {
            throw new Error('dial should not run when hint is present');
          },
        }) as any
    );
    expect(await resolveTargetDisplayName('sandbox.SandboxRecord', 'r1')).toBe('示例记录 08');
    expect(peekTargetDisplayNameHint('sandbox.SandboxRecord', 'r1')).toBe('示例记录 08');
    clearTargetDisplayNameHint('sandbox.SandboxRecord', 'r1');
    expect(peekTargetDisplayNameHint('sandbox.SandboxRecord', 'r1')).toBeNull();
  });
});

test('audit target_record: stash hint works without request service state', async () => {
  await withSeams(async () => {
    // No withContext / req carrier — install TaskWorker path uses globalThis fallback.
    stashTargetDisplayNameHint('sandbox.SandboxRecord', 'no-req', '试验场主示例');
    expect(peekTargetDisplayNameHint('sandbox.SandboxRecord', 'no-req')).toBe('试验场主示例');
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => {
            throw new Error('dial should not run when global hint is present');
          },
        }) as any
    );
    expect(await resolveTargetDisplayName('sandbox.SandboxRecord', 'no-req')).toBe('试验场主示例');
    clearTargetDisplayNameHint('sandbox.SandboxRecord', 'no-req');
    expect(peekTargetDisplayNameHint('sandbox.SandboxRecord', 'no-req')).toBeNull();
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

test('audit target_record: resolveTargetDisplayName prefers Title when DisplayName is Id', async () => {
  await withSeams(async () => {
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [
            {
              Id: 'r1',
              DisplayName: 'r1',
              Title: { zh_CN: 'O2M 虚拟化手测', en_US: 'O2M Virtualize Hand Test' },
            },
          ],
        }) as any
    );
    expect(await resolveTargetDisplayName('sandbox.SandboxRecord', 'r1')).toBe('O2M 虚拟化手测');
  });
});

test('audit target_record: resolveTargetDisplayName skips deny-read Title', async () => {
  await withSeams(async () => {
    __setTargetDenyReadFieldsForTest(['Title']);
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [
            {
              Id: 'r1',
              DisplayName: 'r1',
              Title: { zh_CN: 'Secret Title', en_US: 'Secret Title' },
              NameChar: 'Visible Name',
            },
          ],
        }) as any
    );
    expect(await resolveTargetDisplayName('sandbox.SandboxRecord', 'r1')).toBe('Visible Name');

    // Deny-read Name source also drops DisplayName (may be derived from Name).
    __setTargetDenyReadFieldsForTest(['Name']);
    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [
            {
              Id: 'r1',
              DisplayName: 'Secret Name',
              Name: 'Secret Name',
              NameChar: 'Visible Name',
            },
          ],
        }) as any
    );
    expect(await resolveTargetDisplayName('sandbox.SandboxRecord', 'r1')).toBe('Visible Name');

    __setTargetDenyReadFieldsForTest(['Title', 'NameChar', 'Name', 'DisplayName']);
    expect(await resolveTargetDisplayName('sandbox.SandboxRecord', 'r1')).toBeNull();
  });
});

test('audit target_record: resolveTargetLabelFields falls back when model ctor is missing', () => {
  expect(resolveTargetLabelFields('')).toEqual(['Id', 'DisplayName']);
  expect(resolveTargetLabelFields('audit.MissingModelZzz')).toEqual(['Id', 'DisplayName']);
});

test('audit target_record: resolveTargetDisplayName returns null on miss / blank / dial failure', async () => {
  await withSeams(async () => {
    expect(await resolveTargetDisplayName('', 'r1')).toBeNull();
    expect(await resolveTargetDisplayName('base.UoM', '  ')).toBeNull();

    __setRecordEventTargetDialForTest(
      () =>
        ({
          Search: async () => [{ Id: 'r1', DisplayName: 'r1' }],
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
