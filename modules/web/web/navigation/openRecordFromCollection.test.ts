// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { handoffCache } from '@/web/web/query/utils/handoff';
import { applyIdToPathTemplate, canOpenDetailRow, resolveDetailPath } from './detailPath';
import { openRecordFromCollection } from './openRecordFromCollection';
import { peekOpenRecordPageTitle, clearOpenRecordPageTitle } from './prepareOpenRecordPage';
import { snapshotFromListStore } from './snapshotFromListStore';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { useRecordSetStore } from '@/web/web/stores/recordSetStore';
import {
  clearBrowseWithDeletedFlash,
  consumeBrowseWithDeleted,
} from '@/web/web/query/utils/softDeleteScope';

test('applyIdToPathTemplate replaces :id and appends bare prefixes', () => {
  expect(applyIdToPathTemplate('/base/countries/:id', 'c1')).toBe('/base/countries/c1');
  expect(applyIdToPathTemplate('/base/countries/{id}', 'c1')).toBe('/base/countries/c1');
  expect(applyIdToPathTemplate('/base/countries', 'c1')).toBe('/base/countries/c1');
  expect(applyIdToPathTemplate('/base/countries/c1', 'c1')).toBe('/base/countries/c1');
  expect(applyIdToPathTemplate('/base/countries?tab=details', 'c1')).toBe(
    '/base/countries/c1?tab=details'
  );
  expect(applyIdToPathTemplate('/base/countries#sec', 'c1')).toBe('/base/countries/c1#sec');
  expect(applyIdToPathTemplate('/base/countries/:id', 'a$b')).toBe('/base/countries/a%24b');
  expect(applyIdToPathTemplate('/base/countries/c1?tab=x', 'c1')).toBe('/base/countries/c1?tab=x');
});

test('resolveDetailPath supports templates and factories', () => {
  expect(resolveDetailPath('/base/countries/:id', { Id: 'x' })).toBe('/base/countries/x');
  expect(
    resolveDetailPath(row => `/web/app-settings/${row.App}/${row.Id}`, { Id: '1', App: 'web' })
  ).toBe('/web/app-settings/web/1');
  expect(resolveDetailPath(() => null, { Id: '1' })).toBeNull();
  expect(
    resolveDetailPath(() => ({ name: 'MetaModelDataDetail', params: { id: '1' } }), { Id: '1' })
  ).toEqual({ name: 'MetaModelDataDetail', params: { id: '1' } });
});

test('canOpenDetailRow gates navigation', () => {
  expect(canOpenDetailRow(undefined, { Id: '1' })).toBe(true);
  expect(canOpenDetailRow(false, { Id: '1' })).toBe(false);
  expect(canOpenDetailRow(row => String(row.Id) === 'ok', { Id: 'ok' })).toBe(true);
  expect(canOpenDetailRow(row => String(row.Id) === 'ok', { Id: 'no' })).toBe(false);
  // Parameterless ACL still evaluates when row is missing.
  expect(canOpenDetailRow(() => true, null)).toBe(true);
  expect(canOpenDetailRow(() => false, undefined)).toBe(false);
});

test('snapshotFromListStore builds global index and page ids', () => {
  const store = {
    modelName: 'base.Country',
    state: {
      queryState: {
        appliedFilters: [],
        pagination: { offset: 100, limit: 100 },
        orderBy: [{ field: 'Name', direction: 'asc' }],
        forcedCondition: { IsActive: true },
      },
      result: {
        total: 249,
        rows: [{ Id: 'a' }, { Id: 'b' }, { Id: 'c' }],
      },
    },
    metadata: { fields: {} },
  };
  const entry = snapshotFromListStore(store, {
    model: 'base.Country',
    key: 'base.Country|list',
    rowIndex: 1,
    recordId: 'b',
  });
  expect(entry?.total).toBe(249);
  expect(entry?.index).toBe(101);
  expect(entry?.ids).toEqual(['a', 'b', 'c']);
  expect(entry?.windowStart).toBe(100);
  expect(entry?.condition).toEqual({ IsActive: true });

  // Missing Search total must still span offset + page before clamping index.
  const noTotal = snapshotFromListStore(
    {
      ...store,
      state: {
        ...store.state,
        result: { rows: [{ Id: 'a' }, { Id: 'b' }, { Id: 'c' }] },
      },
    },
    { model: 'base.Country', key: 'k', rowIndex: 2, recordId: 'c' }
  );
  expect(noTotal?.total).toBe(103);
  expect(noTotal?.index).toBe(102);

  expect(snapshotFromListStore(null, { model: 'x', key: 'k', rowIndex: 0 })).toBeNull();
  expect(
    snapshotFromListStore({ state: {} }, { model: '', key: 'k', rowIndex: 0 })
  ).toBeNull();
  // type:record wrapper + empty total clamps index to 0.
  const wrapped = snapshotFromListStore(
    {
      modelName: 'base.Country',
      state: {
        queryState: { pagination: { offset: 0 } },
        result: {
          rows: [{ type: 'record', record: { Id: 'z' } }, { kind: 'more' }],
        },
      },
      metadata: { fields: {} },
    },
    { model: 'base.Country', key: 'k', rowIndex: 0, recordId: 'z' }
  );
  expect(wrapped?.ids).toEqual(['z']);
  expect(wrapped?.total).toBe(1);
  expect(wrapped?.index).toBe(0);
});

test('openRecordFromCollection seeds store and pushes route', async () => {
  setActivePinia(createPinia());
  clearBrowseWithDeletedFlash();
  const pushed: unknown[] = [];
  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: '/base/countries/b',
    entry: {
      key: 'k',
      model: 'base.Country',
      condition: {},
      total: 3,
      index: 1,
      ids: ['a', 'b', 'c'],
      windowStart: 0,
    },
    record: { Id: 'b', DisplayName: 'Belgium' },
  });
  expect(useRecordSetStore().active?.model).toBe('base.Country');
  expect(pushed).toEqual(['/base/countries/b']);
  // Collection open arms tip/title flash only — no beginDisplay handoff (Browse must run).
  expect(handoffCache.get('b')).toBeUndefined();
  expect(peekOpenRecordPageTitle('b')).toBe('Belgium');
  expect(consumeBrowseWithDeleted('b')).toBe(false);
  clearOpenRecordPageTitle('b');

  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: '/auth/users/del-1',
    entry: {
      key: 'k-del',
      model: 'auth.User',
      condition: {},
      total: 1,
      index: 0,
      ids: ['del-1'],
      windowStart: 0,
    },
    record: { Id: 'del-1', Username: 'gone', DeletedAt: '2026-12-01T00:00:00Z' },
  });
  expect(consumeBrowseWithDeleted('del-1')).toBe(true);
  expect(consumeBrowseWithDeleted('del-1')).toBe(false);

  // Resolve id from named-route params when record/entry ids are unavailable.
  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: { name: 'CountryDetail', params: { id: 'from-params' } },
    entry: {
      key: 'k-params',
      model: 'base.Country',
      condition: {},
      total: 0,
      index: 0,
      ids: [],
      windowStart: 0,
    },
    pageTitle: 'From Params',
  });
  expect(peekOpenRecordPageTitle('from-params')).toBe('From Params');
  clearOpenRecordPageTitle('from-params');

  // No resolvable id skips prepareOpenRecordPage but still navigates.
  const beforeLen = pushed.length;
  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: '/base/countries/orphan-path',
    entry: {
      key: 'k-empty',
      model: 'base.Country',
      condition: {},
      total: 0,
      index: 0,
      ids: [],
      windowStart: 0,
    },
  });
  expect(pushed.length).toBe(beforeLen + 1);
  expect(peekOpenRecordPageTitle('')).toBe('');

  // Without Pinia, seed is skipped but navigation still proceeds.
  const { setActivePinia: setPinia } = await import('pinia');
  setPinia(undefined as any);
  const pushedNoPinia: unknown[] = [];
  openRecordFromCollection({
    router: { push: to => pushedNoPinia.push(to) },
    to: '/base/countries/np',
    entry: {
      key: 'np',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['np'],
      windowStart: 0,
    },
  });
  expect(pushedNoPinia).toEqual(['/base/countries/np']);
  setActivePinia(createPinia());

  // Named route object target.
  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: { name: 'CountryDetail', params: { id: 'c' } },
    entry: {
      key: 'k2',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['c'],
      windowStart: 0,
    },
  });
  expect(pushed[pushed.length - 1]).toEqual({ name: 'CountryDetail', params: { id: 'c' } });

  // Failed push clears the seeded session and open-detail tip/title flash.
  setActivePinia(createPinia());
  useBreadcrumbStore().setPendingPageTitle('Stale Tip');
  openRecordFromCollection({
    router: { push: () => Promise.reject(new Error('aborted')) },
    to: '/base/countries/x',
    entry: {
      key: 'k3',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['x'],
      windowStart: 0,
    },
    record: { Id: 'x', DisplayName: 'Should Clear' },
  });
  expect(peekOpenRecordPageTitle('x')).toBe('Should Clear');
  await Promise.resolve();
  await Promise.resolve();
  expect(useRecordSetStore().active).toBeNull();
  expect(peekOpenRecordPageTitle('x')).toBe('');

  // Fulfilled NavigationFailure also clears the seed for that open.
  const VueRouter = await import('vue-router');
  const { router: stub } = (VueRouter as any).createFeStubRouter({
    route: { path: '/', fullPath: '/' },
  });
  stub.beforeEach(() => false);
  const navFailure = await stub.push('/blocked');
  expect((VueRouter as any).isNavigationFailure(navFailure)).toBe(true);
  openRecordFromCollection({
    router: { push: () => Promise.resolve(navFailure) },
    to: '/base/countries/fail',
    entry: {
      key: 'k-fail',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['fail'],
      windowStart: 0,
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(useRecordSetStore().active).toBeNull();

  // Sync push throw clears the seed.
  openRecordFromCollection({
    router: {
      push: () => {
        throw new Error('sync boom');
      },
    },
    to: '/base/countries/sync',
    entry: {
      key: 'k-sync',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['sync'],
      windowStart: 0,
    },
  });
  expect(useRecordSetStore().active).toBeNull();

  // Failed push must not clear a newer session (same collection key, newer generation).
  let rejectFirst: (err: Error) => void = () => undefined;
  const firstPush = new Promise((_, reject) => {
    rejectFirst = reject as (err: Error) => void;
  });
  openRecordFromCollection({
    router: { push: () => firstPush },
    to: '/base/countries/old',
    entry: {
      key: 'same',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['old'],
      windowStart: 0,
    },
  });
  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: '/base/countries/new',
    entry: {
      key: 'same',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['new'],
      windowStart: 0,
    },
  });
  expect(useRecordSetStore().active?.ids).toEqual(['new']);
  rejectFirst(new Error('aborted'));
  await Promise.resolve();
  await Promise.resolve();
  expect(useRecordSetStore().active?.ids).toEqual(['new']);

  // Failed open A must not clear B's newer tip / same-record title flash.
  setActivePinia(createPinia());
  let rejectA: (err: Error) => void = () => undefined;
  const pushA = new Promise((_, reject) => {
    rejectA = reject as (err: Error) => void;
  });
  openRecordFromCollection({
    router: { push: () => pushA },
    to: '/base/countries/x',
    entry: {
      key: 'prep-a',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['x'],
      windowStart: 0,
    },
    record: { Id: 'x', DisplayName: 'Title A' },
  });
  openRecordFromCollection({
    router: { push: to => pushed.push(to) },
    to: '/base/countries/x',
    entry: {
      key: 'prep-b',
      model: 'base.Country',
      condition: {},
      total: 1,
      index: 0,
      ids: ['x'],
      windowStart: 0,
    },
    record: { Id: 'x', DisplayName: 'Title B' },
  });
  expect(peekOpenRecordPageTitle('x')).toBe('Title B');
  expect(useBreadcrumbStore().peekPendingPageTitle()).toBe('Title B');
  rejectA(new Error('aborted'));
  await Promise.resolve();
  await Promise.resolve();
  expect(peekOpenRecordPageTitle('x')).toBe('Title B');
  expect(useBreadcrumbStore().peekPendingPageTitle()).toBe('Title B');
  clearOpenRecordPageTitle('x');
});

test('snapshotFromListStore pageIds override ignores group-only result.rows', () => {
  const entry = snapshotFromListStore(
    {
      modelName: 'base.Country',
      state: {
        queryState: { pagination: { offset: 100 }, orderBy: [{ field: 'Name', direction: 'asc' }] },
        result: {
          total: 40,
          rows: [{ kind: 'group', key: 'g1' }],
        },
      },
      metadata: { fields: {} },
    },
    {
      model: 'base.Country',
      key: 'k',
      rowIndex: 0,
      recordId: 'b',
      pageIds: ['a', 'b', 'c'],
    }
  );
  expect(entry?.ids).toEqual(['a', 'b', 'c']);
  expect(entry?.windowStart).toBe(0);
  expect(entry?.index).toBe(1);
  expect(entry?.total).toBe(40);

  // Empty pageIds must fall back to store rows / Search offset.
  const emptyOverride = snapshotFromListStore(
    {
      modelName: 'base.Country',
      state: {
        queryState: { pagination: { offset: 20 } },
        result: {
          total: 40,
          rows: [{ Id: 'a' }, { Id: 'b' }],
        },
      },
      metadata: { fields: {} },
    },
    {
      model: 'base.Country',
      key: 'k',
      rowIndex: 1,
      recordId: 'b',
      pageIds: [],
    }
  );
  expect(emptyOverride?.ids).toEqual(['a', 'b']);
  expect(emptyOverride?.windowStart).toBe(20);
  expect(emptyOverride?.index).toBe(21);
});

test('snapshotFromListStore empty total and unmatched recordId', () => {
  const empty = snapshotFromListStore(
    {
      modelName: 'base.Country',
      state: {
        queryState: { pagination: { offset: 5 } },
        result: { total: 0, rows: [] },
      },
      metadata: { fields: {} },
    },
    { model: 'base.Country', key: 'k', rowIndex: 2, recordId: 'missing' }
  );
  expect(empty?.total).toBe(5);
  // unmatched id keeps offset+rowIndex then clamps into [0, total-1]
  expect(empty?.index).toBe(4);

  const zero = snapshotFromListStore(
    {
      modelName: 'base.Country',
      state: {
        queryState: { pagination: { offset: 0 } },
        result: { rows: [] },
      },
      metadata: { fields: {} },
    },
    { model: 'base.Country', key: 'k', rowIndex: 0 }
  );
  expect(zero?.total).toBe(0);
  expect(zero?.index).toBe(0);

  // Non-record objects without Id/id are skipped (unwrap returns null).
  const skipped = snapshotFromListStore(
    {
      modelName: 'base.Country',
      state: {
        queryState: { pagination: { offset: 0 } },
        result: { rows: [{ Name: 'no-id' }, null, 'x', { Id: 'kept' }] },
      },
      metadata: { fields: {} },
    },
    { model: 'base.Country', key: 'k', rowIndex: 0, recordId: 'kept' }
  );
  expect(skipped?.ids).toEqual(['kept']);
});
