// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaFieldModel from '@/meta/service/models/field';
import type MetaModelModel from '@/meta/service/models/model';
import Role from './role';
import RoleFieldRule from './role_field_rule';
import { evaluateFieldRules } from './user/_field_rule_eval';

const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');
const MetaField = createServiceByModel<typeof MetaFieldModel>('meta.MetaField');

function uid(prefix: string): string {
  const xid = (globalThis as any).$choysum?.xid?.New?.();
  const u = typeof xid === 'string' && xid.trim() ? xid.trim() : String(Date.now());
  return `${prefix}_${u}`;
}

async function expectThrows(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err: any) {
    const cause = err?.cause;
    const message = cause instanceof Error ? cause.message : err instanceof Error ? err.message : String(err);
    return String(message || '');
  }
  throw new Error('expected throw');
}

test('RoleFieldRule create defaults Allow and rejects duplicate batch scopes', async () => {
  const role = await withPermissionGraphBypass(() =>
    Role.Create({ Name: uid('role'), Code: uid('RFR'), IsActive: true, IsBuiltIn: false } as any, ['Id'] as any),
  );
  const roleId = String((role as any)?.Id || '').trim();
  const models = await MetaModel.Search(
    { And: [['Application', '=', 'auth'], ['Name', '=', 'User']] } as any,
    { fields: ['Id'], limit: 1 } as any,
  );
  const modelId = String((models as any)?.[0]?.Id || '').trim();
  const fields = await MetaField.Search(['ModelId', '=', modelId] as any, { fields: ['Id', 'Name'], limit: 20 } as any);
  const fieldId = String((fields || []).find((row: any) => row.Name === 'Username')?.Id || '').trim();

  const created = await RoleFieldRule.Create(
    {
      RoleId: { Id: roleId } as any,
      MetaModelId: modelId,
      MetaFieldId: fieldId,
      MetaApplicationId: null,
      Op: 'read',
    } as any,
    ['Id', 'Allow'] as any,
  );
  expect((created as any).Allow === true || (created as any).Allow === 1).toBe(true);

  const dup = await expectThrows(() =>
    RoleFieldRule.CreateMany(
      [
        {
          RoleId: { Id: roleId } as any,
          MetaModelId: modelId,
          MetaFieldId: fieldId,
          MetaApplicationId: null,
          Op: 'write',
        },
        {
          RoleId: { Id: roleId } as any,
          MetaModelId: modelId,
          MetaFieldId: fieldId,
          MetaApplicationId: null,
          Op: 'write',
        },
      ] as any,
      ['Id'] as any,
    ),
  );
  expect(dup.includes('already exists')).toBe(true);

  await RoleFieldRule.Update(['Id', '=', String((created as any).Id)] as any, { Allow: false, Op: 'read' } as any, [
    'Id',
  ] as any);

  const createdId = String((created as any).Id || '').trim();
  expect(await RoleFieldRule.Delete(['Id', '=', createdId] as any)).toBe(1);
  const revived = await RoleFieldRule.CreateMany(
    [
      {
        RoleId: { Id: roleId } as any,
        MetaModelId: modelId,
        MetaFieldId: fieldId,
        MetaApplicationId: null,
        Op: 'read',
      },
    ] as any,
    ['Id'] as any,
  );
  expect(String((revived[0] as any)?.Id || '')).toBe(createdId);

  const orig = RoleFieldRule.Search.bind(RoleFieldRule);
  (RoleFieldRule as any).Search = async () => [{ Id: 'bad', RoleId: roleId, Op: 'maybe', Allow: true }];
  try {
    const message = await expectThrows(() =>
      evaluateFieldRules({
        appName: 'auth',
        modelName: 'User',
        modelFullName: 'auth.User',
        roleIds: [roleId],
      }),
    );
    expect(message.includes('invalid field rule Op')).toBe(true);
  } finally {
    (RoleFieldRule as any).Search = orig;
  }
});
