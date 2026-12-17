// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { replaceStoreFactory } from '@/web/web/stores/registry';
import { createModelStore } from '@/web/web/stores/registry';
import {
  accessTokenSessionCountCondition,
  sessionCountStatValue,
  shouldBlankSessionCountBeforeFetch,
} from './token_form_stats';

test('accessTokenSessionCountCondition targets AccessTokenId', () => {
  expect(accessTokenSessionCountCondition('tok-jti-abcdef')).toEqual([
    'AccessTokenId',
    '=',
    'tok-jti-abcdef',
  ]);
});

test('sessionCountStatValue shows zero and hides non-finite counts', () => {
  expect(sessionCountStatValue(0)).toBe(0);
  expect(sessionCountStatValue(3)).toBe(3);
  expect(sessionCountStatValue(Number.NaN)).toBe('');
});

test('shouldBlankSessionCountBeforeFetch clears only when token JTI changes', () => {
  expect(shouldBlankSessionCountBeforeFetch('', 'prev')).toBe(false);
  expect(shouldBlankSessionCountBeforeFetch('same', 'same')).toBe(false);
  expect(shouldBlankSessionCountBeforeFetch('new', 'prev')).toBe(true);
});

test('auth.Session Count uses accessTokenSessionCountCondition shape', async () => {
  const calls: unknown[] = [];
  const restore = replaceStoreFactory('auth.Session', () => ({
    Count: async (cond: unknown) => {
      calls.push(cond);
      return 0;
    },
  }));
  try {
    const sessionStore = createModelStore('auth.Session') as {
      Count: (cond: unknown) => Promise<number>;
    };
    const cond = accessTokenSessionCountCondition('tok-jti-abcdef');
    const n = await sessionStore.Count(cond);
    expect(calls).toEqual([cond]);
    expect(n).toBe(0);
    expect(sessionCountStatValue(n)).toBe(0);
  } finally {
    restore();
  }
});