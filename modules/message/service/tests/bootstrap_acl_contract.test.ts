// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import bootstrap from '../../data/bootstrap.json';

type ServiceRef = { serviceRef?: string };
type BootstrapRecord = {
  name: string;
  model: string;
  values: {
    Mode?: string;
    MetaServiceId?: ServiceRef;
    MetaModelId?: { modelRef?: string };
    Condition?: { And?: unknown[] };
    PermRead?: boolean;
  };
};

const records = (bootstrap as { records: BootstrapRecord[] }).records;

function rmaByService(): Map<string, BootstrapRecord[]> {
  const map = new Map<string, BootstrapRecord[]>();
  for (const row of records) {
    if (row.model !== 'RoleMethodAccess') continue;
    const service = String(row.values.MetaServiceId?.serviceRef || '').trim();
    if (!service) continue;
    const list = map.get(service) ?? [];
    list.push(row);
    map.set(service, list);
  }
  return map;
}

test('message bootstrap allows SearchByRecord/Post and denies bare Message Search/Browse', () => {
  const byService = rmaByService();

  const searchByRecord = byService.get('message.Message/SearchByRecord') || [];
  expect(searchByRecord.some(r => r.values.Mode === 'allow')).toBe(true);

  const post = byService.get('message.Message/Post') || [];
  expect(post.some(r => r.values.Mode === 'allow')).toBe(true);

  for (const service of ['message.Message/Search', 'message.Message/Browse', 'message.Message/BrowseMany'] as const) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Mode === 'deny')).toBe(true);
    expect(rows.every(r => r.values.Mode !== 'allow')).toBe(true);
  }
});

test('message bootstrap Message read RR stays empty And (probe + RMA gate the client path)', () => {
  const messageRead = records.find(r => r.name === 'rrr_base_user_message_read');
  expect(messageRead).toBeTruthy();
  expect(messageRead?.model).toBe('RoleRecordRule');
  expect(messageRead?.values.MetaModelId?.modelRef).toBe('message.Message');
  expect(messageRead?.values.PermRead).toBe(true);
  expect(messageRead?.values.Condition).toEqual({ And: [] });
});
