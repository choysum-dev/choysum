// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  decideScopeModes,
  evaluatePackMethod,
  groupRowsByRoleId,
  roleIdFromRow,
  evaluatePackUiResource,
} from './_pack_eval';

test('roleIdFromRow falls back only when a single role is requested', () => {
  expect(roleIdFromRow({ Id: 'r1' }, ['fallback'])).toBe('r1');
  expect(roleIdFromRow(null, ['only'])).toBe('only');
  expect(roleIdFromRow('', ['a', 'b'])).toBe('');
});

test('groupRowsByRoleId drops unresolved RoleId when multiple fallbacks exist', () => {
  const grouped = groupRowsByRoleId([{ RoleId: null }, { RoleId: 'r1' }], ['r1', 'r2']);
  expect(grouped.get('r1')?.length).toBe(1);
  expect(grouped.has('r2')).toBe(false);
});

test('decideScopeModes returns undefined when no allow or deny is present', () => {
  expect(decideScopeModes([])).toBeUndefined();
  expect(decideScopeModes(['maybe' as any])).toBeUndefined();
  expect(decideScopeModes(['allow', 'deny'])).toBe('deny');
});

test('evaluatePackMethod reports manual allow, deny, and mixed-scope misses', () => {
  const target = { irServiceId: 'svc', modelId: 'model', irApplicationId: 'app' };
  expect(
    evaluatePackMethod(
      [{ Id: 'a', MetaServiceId: 'svc', Allow: true }],
      [],
      target,
      []
    ).decision
  ).toBe('allow');
  expect(
    evaluatePackMethod(
      [{ Id: 'd', MetaServiceId: 'svc', Allow: false }],
      [],
      target,
      []
    ).decision
  ).toBe('deny');
  expect(
    evaluatePackMethod(
      [{ Id: 'x', MetaServiceId: 'svc', MetaModelId: 'model', Allow: true }],
      [],
      target,
      []
    ).reason
  ).toBe('method_access_no_manual_rule');
});

test('evaluatePackUiResource ignores grants that mix application and resource scope', () => {
  const decision = evaluatePackUiResource(
    [{ MetaApplicationId: 'app', MetaUiResourceId: 'res', Allow: true }],
    { dbId: 'db', resourceId: 'res', appId: 'app' }
  );
  expect(decision.decision).toBe('none');
});
