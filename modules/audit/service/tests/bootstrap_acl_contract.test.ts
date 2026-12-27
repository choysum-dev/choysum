// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import bootstrap from '../../data/bootstrap.json';

const USER_ROLE_REF = 'auth.role_user';

type ServiceRef = { serviceRef?: string };
type RoleRef = { ref?: string };
type BootstrapRecord = {
  name: string;
  model: string;
  values: {
    Allow?: boolean;
    Kind?: string;
    RoleId?: RoleRef;
    MetaServiceId?: ServiceRef | null;
    MetaModelId?: { modelRef?: string } | null;
    Condition?: { And?: unknown[] };
    PermRead?: boolean;
    PermWrite?: boolean;
    PermCreate?: boolean;
    PermDelete?: boolean;
  };
};

const records = (bootstrap as { records: BootstrapRecord[] }).records;

function isBaseUserRole(row: BootstrapRecord): boolean {
  return String(row.values.RoleId?.ref || '').trim() === USER_ROLE_REF;
}

function baseUserRma(): BootstrapRecord[] {
  return records.filter(r => r.model === 'RoleMethodAccess' && isBaseUserRole(r));
}

test('audit bootstrap denies RecordEvent at model scope and allows SearchByRecord for user', () => {
  const rows = baseUserRma();
  const searchByRecord = rows.filter(
    row => String(row.values.MetaServiceId?.serviceRef || '').trim() === 'audit.RecordEvent/SearchByRecord'
  );
  expect(searchByRecord.some(r => r.values.Allow === true)).toBe(true);
  expect(searchByRecord.every(r => r.values.Allow !== false)).toBe(true);

  const modelDeny = rows.find(
    row =>
      row.values.Allow === false &&
      String(row.values.MetaModelId?.modelRef || '').trim() === 'audit.RecordEvent' &&
      !String(row.values.MetaServiceId?.serviceRef || '').trim()
  );
  expect(modelDeny).toBeTruthy();
});

test('audit bootstrap RecordEvent read RR stays empty And grant for user', () => {
  const readRule = records.find(r => r.name === 'rrr_user_audit_record_event_read' && isBaseUserRole(r));
  expect(readRule).toBeTruthy();
  expect(readRule?.model).toBe('RoleRecordRule');
  expect(readRule?.values.Kind).toBe('grant');
  expect(readRule?.values.MetaModelId?.modelRef).toBe('audit.RecordEvent');
  expect(readRule?.values.PermRead).toBe(true);
  expect(readRule?.values.PermWrite).toBe(false);
  expect(readRule?.values.Condition).toEqual({ And: [] });
});
