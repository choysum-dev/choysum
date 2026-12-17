// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import {
  clearModelRouteIndex,
  rebuildModelRouteIndex,
} from '@/web/web/navigation/modelRouteIndex';
import {
  decodeForcedCondition,
  FORCED_QUERY_KEY,
  FORCED_QUERY_MAX_CHARS,
} from './forcedConditionQuery';
import { openRelatedCollection } from './openRelatedCollection';

test('openRelatedCollection no-ops when forced condition cannot be encoded', () => {
  setActivePinia(createPinia());
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/tokens',
      name: 'TokenList',
      meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
    },
  ];
  rebuildModelRouteIndex(routes as any);
  const pushes: unknown[] = [];
  const huge = ['Name', 'ilike', 'x'.repeat(FORCED_QUERY_MAX_CHARS)] as any;
  openRelatedCollection({
    router: { push: (to) => pushes.push(to), getRoutes: () => routes },
    model: 'auth.Token',
    forcedCondition: huge,
  });
  expect(pushes).toEqual([]);
  clearModelRouteIndex();
});

test('openRelatedCollection no-ops on blank model', () => {
  const pushes: unknown[] = [];
  openRelatedCollection({
    router: { push: (to) => pushes.push(to) },
    model: '  ',
    forcedCondition: ['UserId', '=', 'u1'] as any,
  });
  expect(pushes).toEqual([]);
});

test('openRelatedCollection no-ops when collection route is missing', () => {
  clearModelRouteIndex();
  const pushes: unknown[] = [];
  openRelatedCollection({
    router: { push: (to) => pushes.push(to), getRoutes: () => [] },
    model: 'auth.MissingModel',
    forcedCondition: ['UserId', '=', 'u1'] as any,
  });
  expect(pushes).toEqual([]);
  clearModelRouteIndex();
});

test('openRelatedCollection pushes named collection with forced query', () => {
  setActivePinia(createPinia());
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/sessions',
      name: 'SessionList',
      meta: { model: 'auth.Session', pageKind: 'collection', viewKind: 'list' },
    },
  ];
  rebuildModelRouteIndex(routes as any);

  const pushes: unknown[] = [];
  openRelatedCollection({
    router: {
      push: (to) => pushes.push(to),
      getRoutes: () => routes,
    },
    model: 'auth.Session',
    forcedCondition: ['UserId', '=', 'u42'] as any,
  });

  expect(pushes).toHaveLength(1);
  const to = pushes[0] as { name: string; params: Record<string, unknown>; query: Record<string, unknown> };
  expect(to.name).toBe('SessionList');
  expect(decodeForcedCondition(to.query)).toEqual(['UserId', '=', 'u42']);
  expect(to.query[FORCED_QUERY_KEY]).toBeTruthy();
  clearModelRouteIndex();
});

test('openRelatedCollection defaults viewKind to list and merges extra query', () => {
  setActivePinia(createPinia());
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/tokens',
      name: 'TokenList',
      meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
    },
    {
      path: '/auth/tokens/kanban',
      name: 'TokenKanban',
      meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'kanban' },
    },
  ];
  rebuildModelRouteIndex(routes as any);

  const pushes: unknown[] = [];
  openRelatedCollection({
    router: { push: (to) => pushes.push(to), getRoutes: () => routes },
    model: 'auth.Token',
    viewKind: 'kanban',
    forcedCondition: ['UserId', '=', 'u1'] as any,
    query: { tab: 'x' },
  });

  expect(pushes).toHaveLength(1);
  const to = pushes[0] as { name: string; query: Record<string, unknown> };
  expect(to.name).toBe('TokenKanban');
  expect(to.query.tab).toBe('x');
  expect(decodeForcedCondition(to.query)).toEqual(['UserId', '=', 'u1']);
  clearModelRouteIndex();
});

test('openRelatedCollection ignores router index sync failures', () => {
  setActivePinia(createPinia());
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/tokens',
      name: 'TokenList',
      meta: { model: 'auth.Token', pageKind: 'collection', viewKind: 'list' },
    },
  ];
  rebuildModelRouteIndex(routes as any);
  const pushes: unknown[] = [];
  openRelatedCollection({
    router: {
      push: (to) => pushes.push(to),
      getRoutes: () => {
        throw new Error('sync failed');
      },
    },
    model: 'auth.Token',
    forcedCondition: ['UserId', '=', 'u1'] as any,
  });
  expect(pushes).toHaveLength(1);
  clearModelRouteIndex();
});

test('openRelatedCollection pushes path-only collection routes', () => {
  setActivePinia(createPinia());
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/plain-tokens',
      meta: { model: 'auth.PlainToken', pageKind: 'collection', viewKind: 'list' },
    },
  ];
  rebuildModelRouteIndex(routes as any);
  const pushes: unknown[] = [];
  openRelatedCollection({
    router: { push: (to) => pushes.push(to), getRoutes: () => routes },
    model: 'auth.PlainToken',
    forcedCondition: ['UserId', '=', 'u1'] as any,
  });
  expect(pushes).toHaveLength(1);
  const to = pushes[0] as { path: string; query: Record<string, unknown> };
  expect(to.path).toBe('/auth/plain-tokens');
  expect(decodeForcedCondition(to.query)).toEqual(['UserId', '=', 'u1']);
  clearModelRouteIndex();
});

test('openRelatedCollection spreads object location and merges query', () => {
  setActivePinia(createPinia());
  clearModelRouteIndex();
  const routes = [
    {
      path: '/auth/sessions/:scopeId',
      name: 'SessionListScoped',
      meta: { model: 'auth.Session', pageKind: 'collection', viewKind: 'list' },
    },
  ];
  rebuildModelRouteIndex(routes as any);

  const pushes: unknown[] = [];
  openRelatedCollection({
    router: { push: (to) => pushes.push(to), getRoutes: () => routes },
    model: 'auth.Session',
    params: { scopeId: '9' },
    forcedCondition: ['UserId', '=', 'u1'] as any,
    query: { tab: 'y' },
  });

  expect(pushes).toHaveLength(1);
  const to = pushes[0] as {
    name: string;
    params: Record<string, unknown>;
    query: Record<string, unknown>;
  };
  expect(to.name).toBe('SessionListScoped');
  expect(to.params.scopeId).toBe('9');
  expect(to.query.tab).toBe('y');
  expect(decodeForcedCondition(to.query)).toEqual(['UserId', '=', 'u1']);
  clearModelRouteIndex();
});
