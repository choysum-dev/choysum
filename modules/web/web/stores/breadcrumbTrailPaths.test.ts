// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  breadcrumbTrailContainsPath,
  syncBreadcrumbTrailPaths,
} from './breadcrumbTrailPaths';

test('syncBreadcrumbTrailPaths mirrors non-empty paths for exact lookup', () => {
  syncBreadcrumbTrailPaths(['', '/auth/users', '/base/companies/c1']);
  expect(breadcrumbTrailContainsPath('')).toBe(false);
  expect(breadcrumbTrailContainsPath('/auth/users')).toBe(true);
  expect(breadcrumbTrailContainsPath('/base/companies/c1')).toBe(true);
  expect(breadcrumbTrailContainsPath('/base/companies')).toBe(false);

  syncBreadcrumbTrailPaths([]);
  expect(breadcrumbTrailContainsPath('/auth/users')).toBe(false);
});
