// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

// Inlined from _role_ui_projection.ts for pure-function testing.
function normalizeRefId(value: unknown): string | null {
  if (value == null) return null;
  const raw = typeof value === 'object' ? ((value as any).Id ?? null) : value;
  const s = String(raw ?? '').trim();
  return s ? s : null;
}

function isAllowResourceScope(row: any): boolean {
  const rec = row && typeof row === 'object' ? row : {};
  const uiResourceId = normalizeRefId((rec as any)?.MetaUiResourceId);
  const appId = normalizeRefId((rec as any)?.MetaApplicationId);
  return (rec as any).Allow !== false && !!uiResourceId && appId == null;
}

function makeAllowResourceEntries(
  ids: string[],
  existingIdByResource?: Map<string, string>,
): Array<Record<string, any>> {
  return ids.map(id => {
    const row: Record<string, any> = {
      Allow: true,
      MetaApplicationId: null,
      MetaUiResourceId: id,
    };
    const existingId = existingIdByResource?.get(id);
    if (existingId) row.Id = existingId;
    return row;
  });
}

function extractUiResourcesArray(v: any): any[] | null {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && Array.isArray((v as any).replace)) return (v as any).replace;
  return null;
}

function mergeAccessIntoUiResources(baseRows: Array<Record<string, any>>, accessIds: string[]): Array<Record<string, any>> {
  const preserved = (baseRows || []).filter(row => !isAllowResourceScope(row));
  const existingIdByResource = new Map<string, string>();
  for (const row of baseRows || []) {
    if (!isAllowResourceScope(row)) continue;
    const resourceId = normalizeRefId(row?.MetaUiResourceId);
    const id = normalizeRefId(row?.Id);
    if (!resourceId || !id || existingIdByResource.has(resourceId)) continue;
    existingIdByResource.set(resourceId, id);
  }
  const allowRows = makeAllowResourceEntries(accessIds, existingIdByResource);
  return [...preserved, ...allowRows];
}

function wantsAccessField(selection: any): boolean {
  if (selection == null) return false;
  if (typeof selection === 'string') return selection === 'AccessUiResourceIds';
  if (Array.isArray(selection)) return selection.some(it => wantsAccessField(it));
  if (typeof selection === 'object' && Array.isArray((selection as any).fields)) {
    return wantsAccessField((selection as any).fields);
  }
  return false;
}

test('isAllowResourceScope: returns true for allow with resource id and no app id', () => {
  expect(isAllowResourceScope({ Allow: true, MetaUiResourceId: 'R1' })).toBe(true);
  expect(isAllowResourceScope({ Allow: true, MetaUiResourceId: 'R1', MetaApplicationId: null })).toBe(true);
});

test('isAllowResourceScope: returns false for deny', () => {
  expect(isAllowResourceScope({ Allow: false, MetaUiResourceId: 'R1' })).toBe(false);
});

test('isAllowResourceScope: returns false when app id is present', () => {
  expect(isAllowResourceScope({ Allow: true, MetaUiResourceId: 'R1', MetaApplicationId: 'A1' })).toBe(false);
  expect(isAllowResourceScope({ Allow: true, MetaUiResourceId: 'R1', MetaApplicationId: { Id: 'A1' } })).toBe(false);
});

test('isAllowResourceScope: returns false when resource id is missing', () => {
  expect(isAllowResourceScope({ Allow: true })).toBe(false);
  expect(isAllowResourceScope({ Allow: true, MetaUiResourceId: null })).toBe(false);
});

test('isAllowResourceScope: defaults missing Allow to allow', () => {
  expect(isAllowResourceScope({ MetaUiResourceId: 'R1' })).toBe(true);
});

test('makeAllowResourceEntries: returns array of allow entries', () => {
  const result = makeAllowResourceEntries(['R1', 'R2']);
  expect(result).toEqual([
    { Allow: true, MetaApplicationId: null, MetaUiResourceId: 'R1' },
    { Allow: true, MetaApplicationId: null, MetaUiResourceId: 'R2' },
  ]);
});

test('makeAllowResourceEntries: returns empty for empty ids', () => {
  expect(makeAllowResourceEntries([])).toEqual([]);
});

test('extractUiResourcesArray: returns array as-is', () => {
  expect(extractUiResourcesArray(['a', 'b'])).toEqual(['a', 'b']);
});

test('extractUiResourcesArray: returns replace property from object', () => {
  expect(extractUiResourcesArray({ replace: ['x'] })).toEqual(['x']);
});

test('extractUiResourcesArray: returns null for non-array non-object', () => {
  expect(extractUiResourcesArray('foo')).toBeNull();
  expect(extractUiResourcesArray(null)).toBeNull();
  expect(extractUiResourcesArray(42)).toBeNull();
});

test('extractUiResourcesArray: returns null for object without replace array', () => {
  expect(extractUiResourcesArray({})).toBeNull();
});

test('mergeAccessIntoUiResources: preserves non-allow rows and appends allow entries', () => {
  const base = [
    { Allow: false, MetaUiResourceId: 'R1' },
    { Allow: true, MetaUiResourceId: 'R2' },
  ];
  const result = mergeAccessIntoUiResources(base, ['R3']);
  // Only the deny row is preserved; allow rows are replaced.
  expect(result).toHaveLength(2);
  expect(result[0].Allow).toBe(false);
  expect(result[1].Allow).toBe(true);
  expect(result[1].MetaUiResourceId).toBe('R3');
});

test('mergeAccessIntoUiResources: handles empty base and empty access ids', () => {
  expect(mergeAccessIntoUiResources([], [])).toEqual([]);
  expect(mergeAccessIntoUiResources([], ['R1'])).toEqual([
    { Allow: true, MetaApplicationId: null, MetaUiResourceId: 'R1' },
  ]);
});

test('mergeAccessIntoUiResources: keeps existing allow-row Id for the same resource', () => {
  const result = mergeAccessIntoUiResources(
    [
      { Id: 'grant-1', Allow: true, MetaUiResourceId: 'R1' },
      { Id: 'deny-1', Allow: false, MetaUiResourceId: 'R2' },
    ],
    ['R1', 'R3'],
  );
  expect(result).toEqual([
    { Id: 'deny-1', Allow: false, MetaUiResourceId: 'R2' },
    { Id: 'grant-1', Allow: true, MetaApplicationId: null, MetaUiResourceId: 'R1' },
    { Allow: true, MetaApplicationId: null, MetaUiResourceId: 'R3' },
  ]);
});

test('wantsAccessField: returns false for null/undefined', () => {
  expect(wantsAccessField(null)).toBe(false);
  expect(wantsAccessField(undefined)).toBe(false);
});

test('wantsAccessField: returns true for exact string match', () => {
  expect(wantsAccessField('AccessUiResourceIds')).toBe(true);
});

test('wantsAccessField: returns false for different string', () => {
  expect(wantsAccessField('OtherField')).toBe(false);
});

test('wantsAccessField: returns true if any element in array matches', () => {
  expect(wantsAccessField(['Id', 'AccessUiResourceIds'])).toBe(true);
});

test('wantsAccessField: returns false if no element matches', () => {
  expect(wantsAccessField(['Id', 'Name'])).toBe(false);
});

test('wantsAccessField: recurse into nested fields objects', () => {
  expect(wantsAccessField({ fields: ['AccessUiResourceIds'] })).toBe(true);
  expect(wantsAccessField({ fields: ['Id'] })).toBe(false);
  expect(wantsAccessField({ fields: [{ fields: ['AccessUiResourceIds'] }] })).toBe(true);
});

test('wantsAccessField: returns false for non-matching object', () => {
  expect(wantsAccessField({ x: 1 })).toBe(false);
});
