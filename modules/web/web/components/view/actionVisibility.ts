// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  resolveActionAclChecker,
  type ActionAclChecker,
} from '@/web/web/actionAcl/checker';

/**
 * Standard action slots supported by common web views.
 */
export type ActionIdMap = Partial<
  Record<'create' | 'edit' | 'delete' | 'copy' | 'restore' | 'refresh', string>
>;

/**
 * Optional ACL override; when omitted, {@link resolveActionAclChecker} uses ambient.
 */
export type ActionPredicate = ActionAclChecker | undefined;

/**
 * ACL gate for a UI action id.
 *
 * - Empty / missing id → true (ungated): used by tool slots such as Refresh, and by
 *   callers that intentionally skip ACL with an explicit empty string.
 * - Non-empty id → `override ?? ambient`; missing checker → false (fail-closed).
 *
 * Form/List mutating toolbar slots (create/edit/copy/delete) must use
 * {@link canShowDeclaredAction} so omitting an id hides the button (opt-in).
 */
export function canShowAction(actionId: string | undefined, canAction?: ActionPredicate): boolean {
  const id = String(actionId ?? '').trim();
  if (!id) {
    return true;
  }
  const checker = resolveActionAclChecker(canAction);
  if (typeof checker !== 'function') {
    return false;
  }
  return !!checker(id);
}

/**
 * Opt-in toolbar slot: missing/empty action id → hidden; otherwise ACL via
 * {@link canShowAction}. Prefer this for create/edit/copy/delete on Form/List.
 */
export function canShowDeclaredAction(
  actionId: string | undefined,
  canAction?: ActionPredicate
): boolean {
  const id = String(actionId ?? '').trim();
  if (!id) {
    return false;
  }
  return canShowAction(id, canAction);
}
