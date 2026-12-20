// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildRoleDataRulesCatalog,
  buildServiceModelIndex,
  countRoleDataRulesForNode,
  methodAccessServiceIds,
  defaultRoleDataRuleRecord,
  exclusiveMethodAccessScope,
  matchesRoleDataRuleRow,
  parseRoleDataRulesLeaf,
  refId,
} from './role_data_rules_catalog';

const labels = {
  global: 'Global',
  unassigned: 'Unassigned',
  record: 'Record Rules',
  field: 'Field Rules',
  method: 'Method Access',
};

test('refId reads strings and { Id } objects', () => {
  expect(refId(null)).toBe('');
  expect(refId(' app-1 ')).toBe('app-1');
  expect(refId({ Id: 'm1' })).toBe('m1');
});

test('parseRoleDataRulesLeaf accepts kind leaves and rejects catalog groups', () => {
  const tree = buildRoleDataRulesCatalog(
    [{ Id: 'app-auth', Name: 'auth' }],
    [{ Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false }],
    labels,
  );
  expect(parseRoleDataRulesLeaf(tree[0])).toBeNull();
  expect(parseRoleDataRulesLeaf(tree[0]?.children?.[0])?.kind).toBe('record');
  const auth = tree.find((n) => n.__id === 'app:app-auth');
  expect(parseRoleDataRulesLeaf(auth)).toBeNull();
  const model = auth?.children?.find((n) => n.__id === 'model:model-role');
  expect(parseRoleDataRulesLeaf(model)).toBeNull();
  expect(parseRoleDataRulesLeaf(model?.children?.[0])?.scope).toBe('model');
});

test('buildRoleDataRulesCatalog groups models under application name and adds kind leaves', () => {
  const tree = buildRoleDataRulesCatalog(
    [{ Id: 'app-auth', Name: 'auth' }],
    [
      { Id: 'model-role', Name: 'Role', Application: 'auth', Abstract: false },
      { Id: 'model-abs', Name: 'SkipMe', Application: 'auth', Abstract: true },
      { Id: 'model-orphan', Name: 'Orphan', Application: 'missing' },
    ],
    labels,
  );

  expect(tree[0]?.__id).toBe('global');
  expect(tree[0]?.children?.map((n) => n.__id)).toEqual([
    'kind:record:global',
    'kind:field:global',
    'kind:method:global',
  ]);

  const auth = tree.find((n) => n.__id === 'app:app-auth');
  expect(auth?.children?.some((n) => n.__id === 'kind:record:app:app-auth')).toBe(true);
  expect(auth?.children?.some((n) => n.__id === 'model:model-role')).toBe(true);
  expect(auth?.children?.some((n) => n.__id === 'model:model-abs')).toBe(false);

  const unassigned = tree.find((n) => n.__id === 'unassigned');
  expect(unassigned?.children?.[0]?.__id).toBe('model:model-orphan');
});

test('parseRoleDataRulesLeaf ignores group nodes', () => {
  const tree = buildRoleDataRulesCatalog([{ Id: 'a1', Name: 'auth' }], [], labels);
  expect(parseRoleDataRulesLeaf(tree[0])).toBeNull();
  expect(parseRoleDataRulesLeaf(tree[0]?.children?.[0])).toEqual({
    kind: 'record',
    scope: 'global',
    applicationId: '',
    modelId: '',
  });
});

test('matchesRoleDataRuleRow filters by exclusive scope; logical-model rows stay on Global', () => {
  const globalLeaf = {
    kind: 'field' as const,
    scope: 'global' as const,
    applicationId: '',
    modelId: '',
  };
  const appLeaf = {
    kind: 'record' as const,
    scope: 'application' as const,
    applicationId: 'app-auth',
    modelId: '',
  };
  const modelLeaf = {
    kind: 'method' as const,
    scope: 'model' as const,
    applicationId: 'app-auth',
    modelId: 'model-role',
  };

  expect(matchesRoleDataRuleRow({ MetaApplicationId: null, MetaModelId: null }, globalLeaf)).toBe(true);
  expect(matchesRoleDataRuleRow({ LogicalModelName: 'Partner' }, globalLeaf)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaApplicationId: 'app-auth' }, globalLeaf)).toBe(false);
  expect(matchesRoleDataRuleRow({ MetaApplicationId: 'app-auth' }, appLeaf)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaApplicationId: { Id: 'app-auth' } }, appLeaf)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaModelId: 'model-role' }, modelLeaf)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaModelId: 'other' }, modelLeaf)).toBe(false);
  expect(matchesRoleDataRuleRow({}, null)).toBe(false);
});

test('matchesRoleDataRuleRow hangs service grants under the owning model leaf', () => {
  const globalMethod = {
    kind: 'method' as const,
    scope: 'global' as const,
    applicationId: '',
    modelId: '',
  };
  const userMethod = {
    kind: 'method' as const,
    scope: 'model' as const,
    applicationId: 'app-auth',
    modelId: 'model-user',
  };
  const roleMethod = {
    kind: 'method' as const,
    scope: 'model' as const,
    applicationId: 'app-auth',
    modelId: 'model-role',
  };
  const context = {
    serviceModelById: buildServiceModelIndex([
      { Id: 'svc-browse', ModelId: 'model-user', Name: 'Browse' },
      { Id: 'svc-create', ModelId: { Id: 'model-user' }, Name: 'Create' },
    ]),
  };

  expect(matchesRoleDataRuleRow({ MetaServiceId: null }, globalMethod, context)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaServiceId: 'svc-browse' }, globalMethod, context)).toBe(false);
  expect(matchesRoleDataRuleRow({ MetaServiceId: 'svc-browse' }, userMethod, context)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaServiceId: { Id: 'svc-create' } }, userMethod, context)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaServiceId: 'svc-browse' }, roleMethod, context)).toBe(false);
  expect(matchesRoleDataRuleRow({ MetaServiceId: 'svc-missing' }, globalMethod, context)).toBe(true);
  expect(matchesRoleDataRuleRow({ MetaServiceId: 'svc-missing' }, userMethod, context)).toBe(false);
});

test('methodAccessServiceIds keeps unique MetaService ids from method rows', () => {
  expect(methodAccessServiceIds(null)).toEqual([]);
  expect(
    methodAccessServiceIds([
      { MetaServiceId: null },
      { MetaServiceId: 'svc-browse' },
      { MetaServiceId: { Id: 'svc-browse' } },
      { MetaServiceId: 'svc-create' },
    ]),
  ).toEqual(['svc-browse', 'svc-create']);
});

test('countRoleDataRulesForNode sums descendant leaves using live collections', () => {
  const tree = buildRoleDataRulesCatalog(
    [{ Id: 'app-auth', Name: 'auth' }],
    [{ Id: 'model-user', Name: 'User', Application: 'auth', Abstract: false }],
    labels,
  );
  const context = {
    serviceModelById: buildServiceModelIndex([{ Id: 'svc-browse', ModelId: 'model-user' }]),
  };
  const collections = {
    record: [{ MetaApplicationId: null, MetaModelId: null }, { MetaModelId: 'model-user' }],
    field: [{ MetaApplicationId: 'app-auth', MetaModelId: null }],
    method: [{ MetaServiceId: null }, { MetaServiceId: 'svc-browse' }],
  };
  expect(countRoleDataRulesForNode(tree[0], collections, context)).toBe(2);
  expect(countRoleDataRulesForNode(tree[0]?.children?.[2], collections, context)).toBe(1);
  const auth = tree.find((n) => n.__id === 'app:app-auth');
  expect(countRoleDataRulesForNode(auth, collections, context)).toBe(3);
  const user = auth?.children?.find((n) => n.__id === 'model:model-user');
  expect(countRoleDataRulesForNode(user?.children?.[2], collections, context)).toBe(1);
});

test('exclusiveMethodAccessScope clears Application and Model once a service is set', () => {
  const row = { MetaServiceId: 'svc-browse', MetaApplicationId: 'app-auth', MetaModelId: 'model-user' };
  exclusiveMethodAccessScope(row);
  expect(row).toEqual({
    MetaServiceId: 'svc-browse',
    MetaApplicationId: null,
    MetaModelId: null,
  });
  exclusiveMethodAccessScope({ MetaServiceId: null, MetaModelId: 'model-user' });
});

test('defaultRoleDataRuleRecord prefills exclusive application or model scope', () => {
  expect(defaultRoleDataRuleRecord(null, { Kind: 'grant' })).toEqual({ Kind: 'grant' });
  expect(
    defaultRoleDataRuleRecord(
      { kind: 'record', scope: 'global', applicationId: '', modelId: '' },
      { Kind: 'grant' },
    ),
  ).toEqual({ Kind: 'grant', MetaApplicationId: null, MetaModelId: null });
  expect(
    defaultRoleDataRuleRecord(
      { kind: 'record', scope: 'application', applicationId: 'app-auth', modelId: '' },
      { Kind: 'grant' },
    ),
  ).toEqual({ Kind: 'grant', MetaApplicationId: 'app-auth', MetaModelId: null });
  expect(
    defaultRoleDataRuleRecord(
      { kind: 'method', scope: 'model', applicationId: 'app-auth', modelId: 'model-role' },
      { Mode: 'allow' },
    ),
  ).toEqual({ Mode: 'allow', MetaApplicationId: null, MetaModelId: 'model-role' });
});
