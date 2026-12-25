// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  AuthSessionDeviceInfoMigration,
  coerceStoredDeviceInfo,
} from '@/auth/service/migrations/session_device_info';
import Session from '@/auth/service/models/session';
import { normalizeDeviceInfoInput } from '@/auth/service/models/user/_session_envelopes';

test('normalizeDeviceInfoInput accepts objects and JSON object strings', () => {
  expect(normalizeDeviceInfoInput(undefined)).toBeUndefined();
  expect(normalizeDeviceInfoInput(null)).toBeUndefined();
  expect(normalizeDeviceInfoInput({ ua: 'x' })).toEqual({ ua: 'x' });
  expect(normalizeDeviceInfoInput('{"ua":"x"}')).toEqual({ ua: 'x' });
  expect(normalizeDeviceInfoInput('')).toBeUndefined();
  expect(normalizeDeviceInfoInput('test')).toBeNull();
  expect(normalizeDeviceInfoInput('[]')).toBeNull();
  expect(normalizeDeviceInfoInput('"ua"')).toBeNull();
  expect(normalizeDeviceInfoInput(1)).toBeNull();
  expect(normalizeDeviceInfoInput(['ua'])).toBeNull();
});

test('coerceStoredDeviceInfo keeps JSON objects and wraps leftovers', () => {
  expect(coerceStoredDeviceInfo(null)).toEqual({});
  expect(coerceStoredDeviceInfo('')).toEqual({});
  expect(coerceStoredDeviceInfo('{"userAgent":"a"}')).toEqual({ userAgent: 'a' });
  expect(coerceStoredDeviceInfo({ userAgent: 'a' })).toEqual({ userAgent: 'a' });
  expect(coerceStoredDeviceInfo('plain-text')).toEqual({ raw: 'plain-text' });
  expect(coerceStoredDeviceInfo('[1]')).toEqual({ value: [1] });
  expect(coerceStoredDeviceInfo(7)).toEqual({ value: 7 });
  expect(coerceStoredDeviceInfo(['ua'])).toEqual({ value: ['ua'] });
});

type QueryFn = (sql: string, paramsJSON: string) => Promise<string>;

function withChoysum<T>(patch: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
  const prev = (globalThis as any).$choysum;
  (globalThis as any).$choysum = { ...(prev || {}), ...patch };
  return fn().finally(() => {
    (globalThis as any).$choysum = prev;
  });
}

function columnFromParams(paramsJSON: string): string {
  try {
    const params = JSON.parse(paramsJSON);
    return String(Array.isArray(params) ? params[params.length - 1] || '' : '');
  } catch {
    return '';
  }
}

test('session_device_info pre migration rewrites text columns and skips json', async () => {
  const calls: string[] = [];
  const query: QueryFn = async (sql: string) => {
    calls.push(sql);
    if (sql.includes('PRAGMA table_info')) {
      return JSON.stringify([{ cid: 0 }, { NAME: 'device_info', TYPE: 'TEXT' }]);
    }
    return '[]';
  };
  const replaced: string[] = [];
  await withChoysum(
    {
      db: { dialectName: 'sqlite', query },
      schema: { replaceColumnPre: (table: string, column: string) => replaced.push(`${table}.${column}`) },
    },
    async () => {
      await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
    },
  );
  expect(replaced).toEqual(['auth_session.device_info']);

  await withChoysum(
    {
      db: {
        dialectName: 'mysql',
        query: async (sql: string, paramsJSON: string) => {
          const column = columnFromParams(paramsJSON);
          if (sql.includes('DATA_TYPE')) return JSON.stringify([{ DATA_TYPE: 'json' }]);
          if (column === 'device_info') return JSON.stringify([{ name: 'device_info' }]);
          return '[]';
        },
      },
      schema: { replaceColumnPre: () => replaced.push('mysql') },
    },
    async () => {
      await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
    },
  );
  expect(replaced).toEqual(['auth_session.device_info']);

  await withChoysum(
    {
      db: {
        dialectName: 'postgres',
        query: async (sql: string, paramsJSON: string) => {
          const column = columnFromParams(paramsJSON);
          if (sql.includes('data_type')) return JSON.stringify([{ data_type: 'jsonb' }]);
          if (column === 'device_info') return JSON.stringify([{ COLUMN_NAME: 'device_info' }]);
          return null as unknown as string;
        },
      },
      schema: { replaceColumnPre: () => replaced.push('pg') },
    },
    async () => {
      await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
    },
  );
  expect(replaced).toEqual(['auth_session.device_info']);
});

test('session_device_info pre migration no-ops without live column or with obsolete leftover', async () => {
  const replaced: string[] = [];
  await withChoysum(
    {
      db: { dialectName: 'sqlite3', query: async () => '[]' },
      schema: { replaceColumnPre: () => replaced.push('missing') },
    },
    async () => {
      await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
    },
  );
  await withChoysum(
    {
      db: {
        dialectName: 'sqlite',
        query: async () => JSON.stringify([{ name: 'device_info' }, { name: 'device_info__obsolete' }]),
      },
      schema: { replaceColumnPre: () => replaced.push('obsolete') },
    },
    async () => {
      await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
    },
  );
  expect(replaced).toEqual([]);
});

test('session_device_info pre migration requires replaceColumnPre', async () => {
  let threw = '';
  try {
    await withChoysum({ db: { query: async () => '[]' }, schema: {} }, async () => {
      await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
    });
  } catch (err: any) {
    threw = String(err?.message || err);
  }
  expect(threw.includes('replaceColumnPre')).toBe(true);
});

test('session_device_info query helpers reject missing query and bad payloads', async () => {
  const messages: string[] = [];
  for (const query of [undefined, async () => '{"no":"array"}']) {
    try {
      await withChoysum(
        {
          db: query ? { query } : {},
          schema: { replaceColumnPre: () => undefined },
        },
        async () => {
          await AuthSessionDeviceInfoMigration.prepareDeviceInfoJsonColumn();
        },
      );
    } catch (err: any) {
      messages.push(String(err?.message || err));
    }
  }
  expect(messages.some(m => m.includes('db.query'))).toBe(true);
  expect(messages.some(m => m.includes('unexpected query result'))).toBe(true);
});

test('session_device_info post migration copies obsolete rows and drops the column', async () => {
  const writes: Array<{ id: string; info: unknown }> = [];
  const dropped: string[] = [];
  const origSudo = Session.sudo.bind(Session);
  const origUpdate = Session.UpdateById.bind(Session);
  (Session as any).sudo = async (fn: () => unknown) => fn();
  (Session as any).UpdateById = async (id: string, values: any) => {
    writes.push({ id, info: values?.DeviceInfo });
    return { Id: id };
  };

  const page1 = Array.from({ length: 200 }, (_, i) => ({
    ID: i === 0 ? '' : `s${String(i).padStart(3, '0')}`,
    DEVICE_INFO__OBSOLETE: i === 1 ? '{"ua":"a"}' : 'plain',
  }));
  page1[0] = { ID: '', DEVICE_INFO__OBSOLETE: 'skip' };
  let page = 0;
  try {
    await withChoysum(
      {
        db: {
          dialectName: 'sqlite',
          query: async (sql: string) => {
            if (sql.includes('PRAGMA table_info')) {
              return JSON.stringify([{ name: 'device_info' }, { name: 'device_info__obsolete' }]);
            }
            page += 1;
            if (page === 1) return JSON.stringify(page1);
            return JSON.stringify([{ id: 's200', device_info__obsolete: 9 }]);
          },
        },
        schema: {
          replaceColumnDropObsolete: (table: string, column: string) => dropped.push(`${table}.${column}`),
        },
      },
      async () => {
        await AuthSessionDeviceInfoMigration.copyDeviceInfoJsonAndDropObsolete();
      },
    );
  } finally {
    (Session as any).sudo = origSudo;
    (Session as any).UpdateById = origUpdate;
  }

  expect(writes.length).toBe(200);
  expect(writes[0]).toEqual({ id: 's001', info: { ua: 'a' } });
  expect(writes[writes.length - 1]).toEqual({ id: 's200', info: { value: 9 } });
  expect(dropped).toEqual(['auth_session.device_info']);
});

test('session_device_info post migration stops when the next page id does not advance', async () => {
  const origSudo = Session.sudo.bind(Session);
  const origUpdate = Session.UpdateById.bind(Session);
  (Session as any).sudo = async (fn: () => unknown) => fn();
  (Session as any).UpdateById = async (id: string) => ({ Id: id });
  const stuck = Array.from({ length: 200 }, () => ({ id: '', device_info__obsolete: 'x' }));
  let dropped = 0;
  try {
    await withChoysum(
      {
        db: {
          dialectName: 'postgres',
          query: async (sql: string) => {
            if (sql.includes('information_schema')) {
              return [{ name: sql.includes('obsolete') ? 'device_info__obsolete' : 'device_info' }];
            }
            return stuck;
          },
        },
        schema: { replaceColumnDropObsolete: () => { dropped += 1; } },
      },
      async () => {
        await AuthSessionDeviceInfoMigration.copyDeviceInfoJsonAndDropObsolete();
      },
    );
  } finally {
    (Session as any).sudo = origSudo;
    (Session as any).UpdateById = origUpdate;
  }
  expect(dropped).toBe(1);
});

test('session_device_info post migration no-ops without obsolete and errors on missing live column', async () => {
  await withChoysum(
    {
      db: { dialectName: 'sqlite', query: async () => '[]' },
      schema: {},
    },
    async () => {
      await AuthSessionDeviceInfoMigration.copyDeviceInfoJsonAndDropObsolete();
    },
  );

  let threw = '';
  try {
    await withChoysum(
      {
        db: {
          dialectName: 'sqlite',
          query: async () => JSON.stringify([{ name: 'device_info__obsolete' }]),
        },
        schema: {},
      },
      async () => {
        await AuthSessionDeviceInfoMigration.copyDeviceInfoJsonAndDropObsolete();
      },
    );
  } catch (err: any) {
    threw = String(err?.message || err);
  }
  expect(threw.includes('device_info column missing')).toBe(true);

  threw = '';
  try {
    await withChoysum(
      {
        db: {
          dialectName: 'sqlite',
          query: async (sql: string) => {
            if (sql.includes('PRAGMA')) {
              return JSON.stringify([{ name: 'device_info' }, { name: 'device_info__obsolete' }]);
            }
            return '[]';
          },
        },
        schema: {},
      },
      async () => {
        await AuthSessionDeviceInfoMigration.copyDeviceInfoJsonAndDropObsolete();
      },
    );
  } catch (err: any) {
    threw = String(err?.message || err);
  }
  expect(threw.includes('replaceColumnDropObsolete')).toBe(true);
});
