// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { syncFnRecorder } from '@/web/web/__tests__/mountApp';
import { setActionAclChecker } from '@/web/web/actionAcl/checker';
import { canShowAction, canShowDeclaredAction } from './actionVisibility';

describe('canShowAction', () => {
  test('returns true when action id is empty (ungated tool / explicit skip)', () => {
    const checker = syncFnRecorder(() => false);
    expect(canShowAction(undefined, checker)).toBe(true);
    expect(canShowAction('', checker)).toBe(true);
    expect(checker.calls.length).toBe(0);
  });

  test('returns false when checker is missing (fail-closed)', () => {
    setActionAclChecker(undefined);
    expect(canShowAction('auth.action.user_create', undefined)).toBe(false);
  });

  test('uses ambient checker when override omitted', () => {
    setActionAclChecker((id?: string) => id === 'auth.action.user_create');
    expect(canShowAction('auth.action.user_create')).toBe(true);
    expect(canShowAction('auth.action.user_delete')).toBe(false);
    setActionAclChecker(undefined);
  });

  test('delegates to checker when both are provided', () => {
    const checker = syncFnRecorder((id: string | undefined) => id === 'auth.action.user_create');
    expect(canShowAction('auth.action.user_create', checker)).toBe(true);
    expect(canShowAction('auth.action.user_delete', checker)).toBe(false);
    expect(checker.calls.length).toBe(2);
  });
});

describe('canShowDeclaredAction', () => {
  test('returns false when action id is empty (mutating slots are opt-in)', () => {
    const checker = syncFnRecorder(() => true);
    expect(canShowDeclaredAction(undefined, checker)).toBe(false);
    expect(canShowDeclaredAction('', checker)).toBe(false);
    expect(canShowDeclaredAction('   ', checker)).toBe(false);
    expect(checker.calls.length).toBe(0);
  });

  test('delegates to canShowAction ACL when id is present', () => {
    const checker = syncFnRecorder((id: string | undefined) => id === 'auth.action.user_edit');
    expect(canShowDeclaredAction('auth.action.user_edit', checker)).toBe(true);
    expect(canShowDeclaredAction('auth.action.user_delete', checker)).toBe(false);
    setActionAclChecker(undefined);
    expect(canShowDeclaredAction('auth.action.user_edit', undefined)).toBe(false);
  });
});
