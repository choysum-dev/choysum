// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { isSamePathLocationUpdate, resolveNavLoadingPolicy } from './navLoadingPolicy';

test('resolveNavLoadingPolicy defaults omit and unknown to content', () => {
  expect(resolveNavLoadingPolicy({ meta: {} })).toBe('content');
  expect(resolveNavLoadingPolicy({ meta: { navLoading: undefined } })).toBe('content');
  expect(resolveNavLoadingPolicy({ meta: { navLoading: 'nope' as any } })).toBe('content');
});

test('resolveNavLoadingPolicy returns explicit content, route, and none', () => {
  expect(resolveNavLoadingPolicy({ meta: { navLoading: 'content' } })).toBe('content');
  expect(resolveNavLoadingPolicy({ meta: { navLoading: 'route' } })).toBe('route');
  expect(resolveNavLoadingPolicy({ meta: { navLoading: 'none' } })).toBe('none');
});

test('isSamePathLocationUpdate is true for query or hash changes on a landed path', () => {
  expect(
    isSamePathLocationUpdate(
      { path: '/sandbox/records', fullPath: '/sandbox/records' },
      {
        path: '/sandbox/records',
        fullPath: '/sandbox/records?category=root',
        matched: [{ path: '/sandbox/records' }],
      },
    ),
  ).toBe(true);
  expect(
    isSamePathLocationUpdate(
      { path: '/sandbox/records' },
      { path: '/sandbox/records', fullPath: '/sandbox/records#top', matched: [] },
    ),
  ).toBe(true);
});

test('isSamePathLocationUpdate is false for path changes and the initial START location', () => {
  expect(
    isSamePathLocationUpdate(
      { path: '/sandbox/records/1' },
      { path: '/sandbox/records', matched: [{ path: '/sandbox/records' }] },
    ),
  ).toBe(false);
  expect(
    isSamePathLocationUpdate(
      { path: '/' },
      { path: '/', fullPath: '/', matched: [] },
    ),
  ).toBe(false);
  expect(isSamePathLocationUpdate({ path: '/x' }, null)).toBe(false);
});
