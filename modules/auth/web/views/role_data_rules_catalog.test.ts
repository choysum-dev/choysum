// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  buildApplicationNameIndex,
  buildModelApplicationIndex,
  buildRoleDataRulesAppChildren,
  buildRoleDataRulesCatalog,
  buildRoleDataRulesLazyCatalog,
  buildServiceModelIndex,
  countRoleDataRulesForNode,
  methodAccessServiceIds,
  referencedRuleModelIds,
  ruleModelIds,
  unassignedModelCondition,
  defaultRoleDataRuleRecord,
  exclusiveMethodAccessScope,
  matchesRoleDataRuleRow,
  parseRoleDataRulesLeaf,
  refId,
} from './role_data_rules_catalog';

const labels = {
  catalog: 'Service Permissions',
  unassigned: 'Unassigned',
  record: 'Record Rules',
  field: 'Field Rules',
  method: 'Method Access',
  recordGlobal: 'Record Rules (Global)',
  fieldGlobal: 'Field Rules (Global)',
  methodGlobal: 'Method Access (Global)',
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
  expect(parseRoleDataRulesLeaf(tree[0]?.children?.[0])?.scope).toBe('global');
  const auth = tree[0]?.children?.find((n) => n.__id === 'app:app-auth');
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

  expect(tree).toHaveLength(1);
  expect(tree[0]?.__id).toBe('catalog');
  expect(tree[0]?.__label).toBe('Service Permissions');
  expect(tree[0]?.children?.map((n) => n.__id)).toEqual([
    'kind:record:global',
    'kind:field:global',
    'kind:method:global',
    'app:app-auth',
    'unassigned',
  ]);
  expect(tree[0]?.children?.[0]?.__label).toBe('Record Rules (Global)');
  expect(tree[0]?.children?.[1]?.__label).toBe('Field Rules (Global)');
  expect(tree[0]?.children?.[2]?.__label).toBe('Method Access (Global)');

  const auth = tree[0]?.children?.find((n) => n.__id === 'app:app-auth');
  expect(auth?.children?.some((n) => n.__id === 'kind:record:app:app-auth')).toBe(true);
  expect(auth?.children?.some((n) => n.__id === 'model:model-role')).toBe(true);
  expect(auth?.children?.some((n) => n.__id === 'model:model-abs')).toBe(false);

  const unassigned = tree[0]?.children?.find((n) => n.__id === 'unassigned');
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

test('matchesRoleDataRuleRow filters by exclusive scope', () => {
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
  expect(countRoleDataRulesForNode(tree[0], collections, context)).toBe(5);
  expect(countRoleDataRulesForNode(tree[0]?.children?.[0], collections, context)).toBe(1);
  expect(countRoleDataRulesForNode(tree[0]?.children?.[2], collections, context)).toBe(1);
  const auth = tree[0]?.children?.find((n) => n.__id === 'app:app-auth');
  expect(countRoleDataRulesForNode(auth, collections, context)).toBe(3);
  const user = auth?.children?.find((n) => n.__id === 'model:model-user');
  expect(countRoleDataRulesForNode(user?.children?.[2], collections, context)).toBe(1);
});

test('buildRoleDataRulesLazyCatalog leaves application models unloaded and counts from maps', () => {
  const apps = [{ Id: 'app-auth', Name: 'auth' }];
  const models = [
    { Id: 'model-user', Name: 'User', Application: 'auth', Abstract: false },
    { Id: 'model-abs', Name: 'SkipMe', Application: 'auth', Abstract: true },
  ];
  const tree = buildRoleDataRulesLazyCatalog(apps, false, labels);
  const auth = tree[0]?.children?.find((n) => n.__id === 'app:app-auth');
  expect(tree[0]?.children?.some((n) => n.__id === 'unassigned')).toBe(false);
  expect(auth?.children).toBeUndefined();
  expect(auth?.__leafKnown).toBe(false);
  expect(buildRoleDataRulesLazyCatalog(apps, true, labels)[0]?.children?.some((n) => n.__id === 'unassigned')).toBe(
    true,
  );
  expect(buildRoleDataRulesAppChildren('app-auth', models, labels).some((n) => n.__id === 'model:model-user')).toBe(
    true,
  );
  expect(buildRoleDataRulesAppChildren('app-auth', models, labels).some((n) => n.__id === 'model:model-abs')).toBe(
    false,
  );

  const collections = {
    record: [{ MetaApplicationId: null, MetaModelId: null }, { MetaModelId: 'model-user' }],
    field: [{ MetaApplicationId: 'app-auth', MetaModelId: null }],
    method: [{ MetaServiceId: null }, { MetaServiceId: 'svc-browse' }],
  };
  const fullContext = {
    serviceModelById: buildServiceModelIndex([{ Id: 'svc-browse', ModelId: 'model-user' }]),
    modelApplicationById: buildModelApplicationIndex(models),
    applicationNameById: buildApplicationNameIndex(apps),
  };
  const partialContext = {
    serviceModelById: fullContext.serviceModelById,
    modelApplicationById: buildModelApplicationIndex([
      { Id: 'model-user', Name: 'User', Application: 'auth', Abstract: false },
    ]),
    applicationNameById: fullContext.applicationNameById,
  };
  expect(countRoleDataRulesForNode(tree[0], collections, fullContext)).toBe(5);
  expect(countRoleDataRulesForNode(auth, collections, fullContext)).toBe(3);
  expect(countRoleDataRulesForNode(tree[0], collections, partialContext)).toBe(5);
  expect(countRoleDataRulesForNode(auth, collections, partialContext)).toBe(3);

  const recordMapContext = {
    serviceModelById: { 'svc-browse': 'model-user' } as Record<string, string>,
    modelApplicationById: fullContext.modelApplicationById,
    applicationNameById: fullContext.applicationNameById,
  };
  expect(
    matchesRoleDataRuleRow({ MetaServiceId: 'svc-browse' }, { kind: 'method', scope: 'model', modelId: 'model-user' } as any, recordMapContext),
  ).toBe(true);
  const unassignedTree = buildRoleDataRulesLazyCatalog(apps, true, labels);
  const unassigned = unassignedTree[0]?.children?.find((n) => n.__id === 'unassigned');
  const unassignedContext = {
    serviceModelById: fullContext.serviceModelById,
    modelApplicationById: buildModelApplicationIndex([
      { Id: 'model-orphan', Name: 'Orphan', Application: '', Abstract: false },
    ]),
    applicationNameById: fullContext.applicationNameById,
  };
  expect(
    countRoleDataRulesForNode(unassigned, { record: [{ MetaModelId: 'model-orphan' }], field: [], method: [] }, unassignedContext),
  ).toBeGreaterThan(0);
});


test('unassignedModelCondition matches empty or unknown Application names', () => {
  expect(unassignedModelCondition([])).toEqual({
    And: [{ Or: [['Abstract', '=', false], ['Abstract', 'is', null]] }],
  });
  expect(unassignedModelCondition(['auth', ' auth ', ''])).toEqual({
    And: [
      { Or: [['Abstract', '=', false], ['Abstract', 'is', null]] },
      {
        Or: [
          ['Application', 'is', null],
          ['Application', '=', ''],
          ['Application', 'not in', ['auth']],
        ],
      },
    ],
  });
});

test('ruleModelIds and referencedRuleModelIds collect unique model owners', () => {
  const collections = {
    record: [{ MetaModelId: 'model-user' }, { MetaModelId: { Id: 'model-user' } }],
    field: [{ MetaModelId: 'model-role' }],
    method: [{ MetaModelId: null, MetaServiceId: 'svc-browse' }, { MetaModelId: 'model-token' }],
  };
  expect(ruleModelIds(collections)).toEqual(['model-user', 'model-role', 'model-token']);
  expect(
    referencedRuleModelIds(
      collections,
      buildServiceModelIndex([{ Id: 'svc-browse', ModelId: 'model-session' }]),
    ),
  ).toEqual(['model-user', 'model-role', 'model-token', 'model-session']);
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
      { Allow: true },
    ),
  ).toEqual({
    Allow: true,
    MetaApplicationId: null,
    MetaModelId: 'model-role',
    MetaServiceId: null,
  });
});
