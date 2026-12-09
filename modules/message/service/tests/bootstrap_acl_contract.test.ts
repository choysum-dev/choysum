// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import bootstrap from '../../data/bootstrap.json';

const BASE_USER_ROLE_REF = 'auth.role_base_user';

type ServiceRef = { serviceRef?: string };
type RoleRef = { ref?: string };
type BootstrapRecord = {
  name: string;
  model: string;
  values: {
    Mode?: string;
    Kind?: string;
    RoleId?: RoleRef;
    MetaServiceId?: ServiceRef;
    MetaModelId?: { modelRef?: string };
    MetaApplicationId?: unknown;
    LogicalModelName?: string | null;
    Condition?: { And?: unknown[] };
    PermRead?: boolean;
  };
};

const records = (bootstrap as { records: BootstrapRecord[] }).records;

/** True when the bootstrap row targets auth.role_base_user. */
function isBaseUserRole(row: BootstrapRecord): boolean {
  return String(row.values.RoleId?.ref || '').trim() === BASE_USER_ROLE_REF;
}

/** Index base_user RoleMethodAccess rows by serviceRef. */
function baseUserRmaByService(): Map<string, BootstrapRecord[]> {
  const map = new Map<string, BootstrapRecord[]>();
  for (const row of records) {
    if (row.model !== 'RoleMethodAccess' || !isBaseUserRole(row)) continue;
    const service = String(row.values.MetaServiceId?.serviceRef || '').trim();
    if (!service) continue;
    const list = map.get(service) ?? [];
    list.push(row);
    map.set(service, list);
  }
  return map;
}

/**
 * True when a deny lacks an exact serviceRef (global / app / model / logical)
 * and could deny-wins over SearchByRecord/Post.
 */
function isBroaderDeny(row: BootstrapRecord): boolean {
  if (row.values.Mode !== 'deny') return false;
  return !String(row.values.MetaServiceId?.serviceRef || '').trim();
}

/** Bare Message data RPCs denied for base_user; clients use Post + SearchByRecord. */
const BARE_MESSAGE_DENY = [
  'message.Message/Search',
  'message.Message/Browse',
  'message.Message/BrowseMany',
  'message.Message/Count',
  'message.Message/NameSearch',
  'message.Message/NameCreate',
  'message.Message/ReadGroup',
  'message.Message/ReadGroupCount',
  'message.Message/Create',
  'message.Message/CreateMany',
  'message.Message/Copy',
  'message.Message/Update',
  'message.Message/UpdateById',
  'message.Message/Delete',
  'message.Message/DeleteById',
] as const;

const MESSAGE_CLIENT_ALLOW = ['message.Message/SearchByRecord', 'message.Message/Post'] as const;

test('message bootstrap allows SearchByRecord/Post and denies bare Message RPCs for base_user', () => {
  const byService = baseUserRmaByService();
  const baseUserRma = records.filter(r => r.model === 'RoleMethodAccess' && isBaseUserRole(r));

  for (const service of MESSAGE_CLIENT_ALLOW) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Mode === 'allow')).toBe(true);
    // Deny-wins: an allow coexisting with deny would still block the client path.
    expect(rows.every(r => r.values.Mode !== 'deny')).toBe(true);
  }
  expect(baseUserRma.some(isBroaderDeny)).toBe(false);

  for (const service of BARE_MESSAGE_DENY) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Mode === 'deny')).toBe(true);
    expect(rows.every(r => r.values.Mode !== 'allow')).toBe(true);
  }
});

test('message bootstrap Message read RR stays empty And grant for base_user (probe + RMA gate clients)', () => {
  const messageRead = records.find(r => r.name === 'rrr_base_user_message_read' && isBaseUserRole(r));
  expect(messageRead).toBeTruthy();
  expect(messageRead?.model).toBe('RoleRecordRule');
  expect(messageRead?.values.Kind).toBe('grant');
  expect(messageRead?.values.MetaModelId?.modelRef).toBe('message.Message');
  expect(messageRead?.values.PermRead).toBe(true);
  expect(messageRead?.values.Condition).toEqual({ And: [] });
});
