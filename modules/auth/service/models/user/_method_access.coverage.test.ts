// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  evaluatePackManualRequireAllowed,
  evaluatePackRequireAllowed,
  evaluatePersonMethodAccess,
  evaluatePersonRequireAllowed,
  loadUiGrantExpansionForRoles,
  preloadRequireAccessMeta,
  resolveRequireAccessMeta,
} from './_method_access';
import { resetRequestContext } from '../../tests/_request_context_fixtures';

test('method access require helpers cover empty, wildcard, and unknown keys', async () => {
  expect(await evaluatePackRequireAllowed('role', '', [], [], [])).toBe(true);
  expect(await evaluatePackManualRequireAllowed('', [])).toBe(true);
  expect(await evaluatePackRequireAllowed('role', 'not-a-require', [], [], [])).toBe(false);
  expect(await evaluatePackManualRequireAllowed('rpc:/missing.Model/Search', [])).toBe(false);
  expect(await evaluatePersonRequireAllowed([], 'rpc:/auth.User/Search', new Map(), {}, [])).toBe(false);
  expect(await evaluatePersonRequireAllowed(['role'], 'not-a-require', new Map(), {}, [])).toBe(false);
  expect(await evaluatePackRequireAllowed('role', 'rpc:/auth.User/Search', [], [], [])).toBe(false);
  expect(await evaluatePackManualRequireAllowed('rpc:/auth.User/Search', [])).toBe(false);
  expect(
    await evaluatePersonRequireAllowed(['role'], 'rpc:/auth.User/Search', new Map([['role', []]]), { role: [] }, []),
  ).toBe(false);

  const empty = await evaluatePersonMethodAccess([], {
    modelId: 'm',
    irServiceId: 's',
    irApplicationId: 'a',
    scopeOr: [],
    modelKey: 'auth.User',
    methodLower: 'search',
  });
  expect(empty.allowed).toBe(false);

  const expansion = await loadUiGrantExpansionForRoles([]);
  expect(expansion.resources).toEqual([]);

  const wildcard = await resolveRequireAccessMeta('rpc:/auth.User/*');
  expect(wildcard?.methodLower).toBe('*');
  expect(await resolveRequireAccessMeta('rpc:/no.SuchModel/Search')).toBeUndefined();

  await preloadRequireAccessMeta(['rpc:/auth.User/Search', 'rpc:/auth.User/*', 'rpc:/missing.Model/Search', 'bad']);
});

test('method access SQL helpers fall back when query fails or returns odd rows', async () => {
  const root = (globalThis as any).$choysum;
  const prevQuery = root?.db?.query;
  const isHelperSql = (sql: unknown) => {
    const text = String(sql || '');
    return (
      text.includes('SELECT id, name, model_id FROM meta_service') ||
      text.includes('SELECT id, name FROM meta_application') ||
      text.includes('SELECT id, name, application FROM meta_model')
    );
  };
  if (root?.db) {
    root.db.query = async (sql: string, params: string) => {
      if (isHelperSql(sql)) throw new Error('query down');
      return prevQuery ? prevQuery(sql, params) : '[]';
    };
  }
  try {
    await preloadRequireAccessMeta(['rpc:/auth.User/Browse']);
    const named = await resolveRequireAccessMeta('rpc:/auth.User/Browse');
    expect(named == null || typeof named.modelKey === 'string').toBe(true);
  } finally {
    if (root?.db) root.db.query = prevQuery;
  }

  if (root?.db) {
    root.db.query = async (sql: string, params: string) => {
      if (isHelperSql(sql)) return '{"no":"array"}';
      return prevQuery ? prevQuery(sql, params) : '[]';
    };
  }
  try {
    const named = await resolveRequireAccessMeta('rpc:/auth.User/Search');
    expect(named == null || typeof named.modelKey === 'string').toBe(true);
  } finally {
    if (root?.db) root.db.query = prevQuery;
  }

  if (root?.db && prevQuery) {
    resetRequestContext();
    root.db.query = async (sql: string, params: string) => {
      const raw = await prevQuery(sql, params);
      if (!String(sql || '').includes('FROM meta_service')) return raw;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const rows = Array.isArray(parsed) ? parsed : [];
      rows.push({ id: 'svc-extra', name: 'search', model_id: 'other-model' });
      return JSON.stringify(rows);
    };
    try {
      await preloadRequireAccessMeta(['rpc:/auth.User/Search']);
    } finally {
      root.db.query = prevQuery;
    }
  }
});
