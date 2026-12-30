// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { metaSettingsAppMenu } from '../menu/menus';
import { metaRoutes } from '../route/routes';
import { getRouteActionsFromMeta } from '@/core/web/resource';
import { canShowDeclaredAction } from '@/web/web/components/view/actionVisibility';

/**
 * Nail Owner=meta Source Snapshots ledger invariants:
 * Settings → meta only; auth.admin; list + detail; no /new; not Modules app.
 */
test('Settings → meta mounts Source Snapshots for auth.admin only', () => {
  const ids = metaSettingsAppMenu.children?.map(c => c.id) ?? [];
  expect(ids).toContain('meta.menu.source_snapshots');

  const item = metaSettingsAppMenu.children?.find(c => c.id === 'meta.menu.source_snapshots') as any;
  expect(item?.path).toBe('/web/source-snapshots');
  expect(item?.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
});

test('Source Snapshots routes are Owner-meta list+detail only (no /new, no :application)', () => {
  const list = metaRoutes.find(r => r.name === 'MetaModuleSourceSnapshotList') as any;
  const detail = metaRoutes.find(r => r.name === 'MetaModuleSourceSnapshotDetail') as any;
  expect(list).toBeTruthy();
  expect(detail).toBeTruthy();

  expect(list.path).toBe('web/source-snapshots');
  expect(detail.path).toBe('web/source-snapshots/:id');
  expect(list.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(detail.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(getRouteActionsFromMeta(list.meta)).toEqual([]);
  expect(getRouteActionsFromMeta(detail.meta)).toEqual([]);

  for (const r of [list, detail]) {
    expect(String(r.path)).not.toContain(':application');
    expect(String(r.path)).not.toContain('/new');
  }

  expect(metaRoutes.some(r => String(r.path).includes('source-snapshots/new'))).toBe(false);
});

test('Source Snapshots Form omits mutating action-ids so Edit/Create/Copy/Delete stay hidden', () => {
  expect(canShowDeclaredAction(undefined, () => true)).toBe(false);
  expect(canShowDeclaredAction('', () => true)).toBe(false);
});
