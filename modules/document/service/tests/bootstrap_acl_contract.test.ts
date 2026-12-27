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
    MetaApplicationId?: unknown;
    Condition?: { And?: unknown[] };
    PermRead?: boolean;
    PermWrite?: boolean;
    PermCreate?: boolean;
    PermDelete?: boolean;
  };
};

const records = (bootstrap as { records: BootstrapRecord[] }).records;

/** True when the bootstrap row targets auth.role_user. */
function isBaseUserRole(row: BootstrapRecord): boolean {
  return String(row.values.RoleId?.ref || '').trim() === USER_ROLE_REF;
}

/** Index user RoleMethodAccess rows by serviceRef. */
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

function baseUserRma(): BootstrapRecord[] {
  return records.filter(r => r.model === 'RoleMethodAccess' && isBaseUserRole(r));
}

function modelDeny(modelRef: string): BootstrapRecord | undefined {
  return baseUserRma().find(
    row =>
      row.values.Allow === false &&
      String(row.values.MetaModelId?.modelRef || '').trim() === modelRef &&
      !String(row.values.MetaServiceId?.serviceRef || '').trim()
  );
}

function assertClientAllows(byService: Map<string, BootstrapRecord[]>, allow: readonly string[]): void {
  for (const service of allow) {
    const rows = byService.get(service) || [];
    expect(rows.some(r => r.values.Allow === true)).toBe(true);
    expect(rows.every(r => r.values.Allow !== false)).toBe(true);
  }
}

function workflowGrant(modelRef: string): BootstrapRecord | undefined {
  return records.find(
    row =>
      row.model === 'RoleRecordRule' &&
      isBaseUserRole(row) &&
      row.values.Kind === 'grant' &&
      String(row.values.MetaModelId?.modelRef || '').trim() === modelRef
  );
}

const CONTENT_CLIENT_ALLOW = [
  'document.AttachmentContent/PrepareUpload',
  'document.AttachmentContent/FinalizeUpload',
  'document.AttachmentContent/AuthorizeUploadPut',
  'document.AttachmentContent/CommitUploadPut',
] as const;

const BINDING_CLIENT_ALLOW = [
  'document.AttachmentBinding/Bind',
  'document.AttachmentBinding/Unbind',
  'document.AttachmentBinding/BatchDescribe',
  'document.AttachmentBinding/ResolveDownloadContent',
] as const;

const INTERNAL_MODELS = [
  'document.StoredContent',
  'document.AttachmentContent',
  'document.AttachmentBinding',
  'document.AttachmentUploadSession',
  'document.AttachmentMutationLedger',
] as const;

const WORKFLOW_RR_MODELS = [
  'document.AttachmentContent',
  'document.AttachmentBinding',
  'document.AttachmentUploadSession',
  'document.AttachmentMutationLedger',
] as const;

test('document bootstrap denies five internal models at model scope for user', () => {
  for (const modelRef of INTERNAL_MODELS) {
    expect(modelDeny(modelRef)).toBeTruthy();
  }
});

test('document bootstrap allows avatar and form attachment RPCs for user', () => {
  const byService = baseUserRmaByService();
  assertClientAllows(byService, CONTENT_CLIENT_ALLOW);
  assertClientAllows(byService, BINDING_CLIENT_ALLOW);
  // Service allow is more specific than model deny, so PrepareUpload stays open.
  expect((byService.get('document.AttachmentContent/PrepareUpload') || []).some(r => r.values.Allow === true)).toBe(
    true
  );
  const hasServiceDeny = baseUserRma().some(
    row => row.values.Allow === false && String(row.values.MetaServiceId?.serviceRef || '').trim()
  );
  expect(hasServiceDeny).toBe(false);
});

test('document bootstrap workflow RR grants read/write/create/delete on session, content, binding, and ledger', () => {
  for (const modelRef of WORKFLOW_RR_MODELS) {
    const rule = workflowGrant(modelRef);
    expect(rule).toBeTruthy();
    expect(rule?.values.PermRead).toBe(true);
    expect(rule?.values.PermWrite).toBe(true);
    expect(rule?.values.PermCreate).toBe(true);
    expect(rule?.values.PermDelete).toBe(true);
    expect(rule?.values.Condition).toEqual({ And: [] });
  }
});

test('document bootstrap does not grant StoredContent RR to user', () => {
  expect(workflowGrant('document.StoredContent')).toBeUndefined();
});

test('document bootstrap does not gift worker GC methods to user', () => {
  const byService = baseUserRmaByService();
  expect(byService.get('document.AttachmentContent/RunGarbageCollection')).toBeUndefined();
  expect(byService.get('document.AttachmentUploadSession/garbageCollectExpired')).toBeUndefined();
  expect(byService.get('document.AttachmentMutationLedger/garbageCollectRetention')).toBeUndefined();
});

const LIBRARY_MODELS = [
  'document.Folder',
  'document.Tag',
  'document.Document',
  'document.DocumentTag',
] as const;

function modelAllow(modelRef: string): BootstrapRecord | undefined {
  return baseUserRma().find(
    row =>
      row.values.Allow === true &&
      String(row.values.MetaModelId?.modelRef || '').trim() === modelRef &&
      !String(row.values.MetaServiceId?.serviceRef || '').trim(),
  );
}

function fieldAllow(modelRef: string, op: 'read' | 'write'): BootstrapRecord | undefined {
  return records.find(
    row =>
      row.model === 'RoleFieldRule' &&
      isBaseUserRole(row) &&
      String(row.values.MetaModelId?.modelRef || '').trim() === modelRef &&
      (row.values as { Op?: string }).Op === op &&
      row.values.Allow === true,
  );
}

test('document bootstrap grants user model/field/record access on library models', () => {
  for (const modelRef of LIBRARY_MODELS) {
    expect(modelAllow(modelRef)).toBeTruthy();
    expect(fieldAllow(modelRef, 'read')).toBeTruthy();
    expect(fieldAllow(modelRef, 'write')).toBeTruthy();
    const rule = workflowGrant(modelRef);
    expect(rule).toBeTruthy();
    expect(rule?.values.PermRead).toBe(true);
    expect(rule?.values.PermWrite).toBe(true);
    expect(rule?.values.PermCreate).toBe(true);
    expect(rule?.values.PermDelete).toBe(true);
  }
});

test('document bootstrap scopes DocumentTag grants to the document company', () => {
  const rule = workflowGrant('document.DocumentTag');
  expect(rule?.values.Condition).toEqual({
    And: [['DocumentId.CompanyId', 'in', '$companyIds']],
  });
});

test('document bootstrap still denies internal storage models for user', () => {
  for (const modelRef of INTERNAL_MODELS) {
    expect(modelAllow(modelRef)).toBeUndefined();
    expect(modelDeny(modelRef)).toBeTruthy();
  }
});
