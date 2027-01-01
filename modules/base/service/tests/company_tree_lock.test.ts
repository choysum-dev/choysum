// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ChoysumError } from '@/core/service/error';
import Company from '@/base/service/models/company';
import { lockCompanyTreeWrite } from '@/base/service/models/_company_tree_lock';

function queryId(query: unknown): string {
  if (Array.isArray(query) && query[0] === 'Id') return String(query[2] || '').trim();
  const and = (query as { And?: unknown[] } | undefined)?.And;
  if (Array.isArray(and)) {
    for (const cond of and) {
      if (Array.isArray(cond) && cond[0] === 'Id') return String(cond[2] || '').trim();
    }
  }
  return '';
}

test('lockCompanyTreeWrite fails closed when the ancestor set keeps changing', async () => {
  const originalSearch = Company.Search.bind(Company);
  let collectPass = 0;
  (Company as any).Search = async (query: unknown, options?: { forUpdate?: boolean }) => {
    const id = queryId(query) || 'seed-company';
    if (options?.forUpdate) {
      return [{ Id: id }];
    }
    if (id !== 'seed-company') {
      return [{ Id: id, ParentId: null }];
    }
    collectPass += 1;
    return [{ Id: 'seed-company', ParentId: collectPass % 2 === 0 ? 'parent-b' : 'parent-a' }];
  };
  let caught: unknown;
  try {
    await lockCompanyTreeWrite(['seed-company'], []);
  } catch (err) {
    caught = err;
  } finally {
    (Company as any).Search = originalSearch;
  }
  expect(caught instanceof ChoysumError).toBe(true);
  expect((caught as ChoysumError).code).toBe('FAILED_PRECONDITION');
  expect(String((caught as ChoysumError).message || '')).toContain('could not be stabilized');
});
