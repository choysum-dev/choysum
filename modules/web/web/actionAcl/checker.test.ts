// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  getActionAclChecker,
  resolveActionAclChecker,
  setActionAclChecker,
} from './checker';

describe('actionAcl checker registry', () => {
  afterEach(() => {
    setActionAclChecker(undefined);
  });

  test('setActionAclChecker / getActionAclChecker round-trip', () => {
    expect(getActionAclChecker()).toBeUndefined();

    const checker = (id?: string) => id === 'ok';
    setActionAclChecker(checker);
    expect(getActionAclChecker()).toBe(checker);

    setActionAclChecker(undefined);
    expect(getActionAclChecker()).toBeUndefined();
  });

  test('resolveActionAclChecker prefers override over ambient', () => {
    setActionAclChecker(() => false);
    const override = () => true;
    expect(resolveActionAclChecker(override)).toBe(override);
    expect(resolveActionAclChecker(undefined)).toBe(getActionAclChecker());
  });
});
