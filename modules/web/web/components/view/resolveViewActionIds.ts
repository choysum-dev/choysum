// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { toModelActionSnake } from '@/web/web/components/field/nameCreateVisibility';
import type { ActionIdMap } from './actionVisibility';

/**
 * Conventional UI action id for a model op (`defineModelActions` mirror).
 * Does not call defineModelActions (UI_DECL_004 requires literal model ids there).
 */
export function deriveModelOpActionId(
  modelQualifiedName: string | undefined | null,
  op: 'create' | 'edit' | 'delete' | 'copy' | 'restore'
): string | undefined {
  const qn = String(modelQualifiedName ?? '').trim();
  if (!qn) return undefined;
  const parts = qn.split('.');
  if (parts.length !== 2) return undefined;
  const app = String(parts[0] || '').trim();
  const modelName = String(parts[1] || '').trim();
  if (!app || !modelName) return undefined;
  const snake = toModelActionSnake(modelName);
  if (!snake) return undefined;
  return `${app}.action.${snake}_${op}`;
}

function hasOwnActionSlot(actionIds: ActionIdMap | null | undefined, slot: keyof ActionIdMap): boolean {
  return !!actionIds && Object.prototype.hasOwnProperty.call(actionIds, slot);
}

/**
 * Resolve List/Form action ids.
 *
 * Soft-delete Restore is platform-derived when:
 * - caller did not set `restore` (including explicit `''` to hide),
 * - `delete` is a non-empty declared id, and
 * - the model metadata includes DeletedAt.
 */
export function resolveViewActionIds(opts: {
  actionIds?: ActionIdMap | null;
  modelQualifiedName?: string | null;
  hasDeletedAt?: boolean;
}): ActionIdMap {
  const base: ActionIdMap = { ...(opts.actionIds || {}) };
  if (hasOwnActionSlot(opts.actionIds, 'restore')) {
    return base;
  }
  const deleteId = String(base.delete ?? '').trim();
  if (!deleteId || !opts.hasDeletedAt) {
    return base;
  }
  const restoreId = deriveModelOpActionId(opts.modelQualifiedName, 'restore');
  if (!restoreId) {
    return base;
  }
  return { ...base, restore: restoreId };
}

/** True when store field metadata advertises DeletedAt (soft-delete model). */
export function storeHasDeletedAtField(store: {
  metadata?: { fields?: Record<string, unknown> | null } | null;
} | null | undefined): boolean {
  const fields = store?.metadata?.fields;
  if (!fields || typeof fields !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(fields, 'DeletedAt');
}
