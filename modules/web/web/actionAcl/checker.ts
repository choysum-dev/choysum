// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { shallowRef } from 'vue';

/**
 * Predicate for UI action resource ids (auth PermissionState projection).
 */
export type ActionAclChecker = (resourceId: string | undefined) => boolean;

/** Reactive so ACL consumers recompute when auth installs the checker after mount. */
const actionAclCheckerRef = shallowRef<ActionAclChecker | undefined>();

/**
 * Installs the ambient action ACL checker (auth setupApp binds PermissionState).
 */
export function setActionAclChecker(checker: ActionAclChecker | undefined): void {
  actionAclCheckerRef.value = checker;
}

/**
 * Returns the ambient action ACL checker, if installed.
 */
export function getActionAclChecker(): ActionAclChecker | undefined {
  return actionAclCheckerRef.value;
}

/**
 * Resolves the effective checker: explicit override, else ambient.
 */
export function resolveActionAclChecker(
  override?: ActionAclChecker | undefined
): ActionAclChecker | undefined {
  if (typeof override === 'function') {
    return override;
  }
  return actionAclCheckerRef.value;
}
