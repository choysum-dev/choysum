// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withPermissionGraphBypass } from '@/core/service/api/authz_bypass';
import { createServiceByModel } from '@/core/service/rpc';
import type MetaModelDataModel from '@/meta/service/models/model_data';
import type MetaModelModel from '@/meta/service/models/model';
import type MetaModuleModel from '@/meta/service/models/module';
import type MetaServiceModel from '@/meta/service/models/service';
import { newAuthError, AuthErrCode, GrpcCode } from './error';
import RoleFieldRule from './models/role_field_rule';
import RoleMethodAccess from './models/role_method_access';
import {
  PLATFORM_ACL_FIELD_TEMPLATES,
  PLATFORM_ACL_METHOD_TEMPLATES,
  isPlatformAclXmlName,
  platformAclFieldXmlName,
  platformAclMethodXmlName,
} from './platform_acl_templates';

const MetaModelData = createServiceByModel<typeof MetaModelDataModel>('meta.MetaModelData');
const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');
const MetaModule = createServiceByModel<typeof MetaModuleModel>('meta.MetaModule');
const MetaService = createServiceByModel<typeof MetaServiceModel>('meta.MetaService');

const AUTH_APP = 'auth';
const INSTALLED = 'installed';

/** Late-apply request: one host module, or every installed host. */
export type MaterializePlatformAclReq = {
  Module?: string | null;
  AllHosts?: boolean | null;
};

type HostTarget = {
  moduleName: string;
  application: string;
};

function fail(message: string): never {
  throw newAuthError({
    code: AuthErrCode.VALIDATION_FAILED,
    message,
  }).withGrpcCode(GrpcCode.InvalidArgument);
}

async function lookupMetaModelId(application: string, modelName: string): Promise<string> {
  const rows = await MetaModel.Search(
    { And: [['Application', '=', application], ['Name', '=', modelName]] } as any,
    { fields: ['Id'], limit: 1 } as any
  );
  return String(rows?.[0]?.Id ?? '').trim();
}

async function lookupMetaServiceId(modelId: string, methodName: string): Promise<string> {
  const rows = await MetaService.Search(
    { And: [['ModelId', '=', modelId], ['Name', '=', methodName]] } as any,
    { fields: ['Id'], limit: 1 } as any
  );
  return String(rows?.[0]?.Id ?? '').trim();
}

async function resolveRoleId(xmlId: string): Promise<string> {
  const id = String((await MetaModelData.RefOrNull(xmlId)) ?? '').trim();
  if (!id) fail(`platform ACL role ${xmlId} is missing`);
  return id;
}

async function listInstalledHosts(): Promise<HostTarget[]> {
  const rows = await MetaModule.Search(['Status', '=', INSTALLED] as any, {
    fields: ['Name', 'ApplicationStr'],
    limit: 5000,
  } as any);
  const out: HostTarget[] = [];
  for (const row of rows || []) {
    const moduleName = String((row as { Name?: unknown }).Name ?? '').trim();
    if (!moduleName) continue;
    const application = String((row as { ApplicationStr?: unknown }).ApplicationStr ?? '').trim() || moduleName;
    out.push({ moduleName, application });
  }
  return out;
}

async function resolveHosts(req: MaterializePlatformAclReq | null | undefined): Promise<HostTarget[]> {
  const allHosts = req?.AllHosts === true;
  const moduleName = String(req?.Module ?? '').trim();
  const installed = await listInstalledHosts();
  if (allHosts || !moduleName) return installed;
  const hit = installed.find(h => h.moduleName === moduleName);
  if (!hit) fail(`platform ACL host module ${moduleName} is not installed`);
  return [hit];
}

async function ensureMapping(opts: {
  hostModule: string;
  name: string;
  modelName: 'RoleMethodAccess' | 'RoleFieldRule';
  resId: string;
}): Promise<void> {
  const existing = await MetaModelData.Search(
    {
      And: [
        ['Module', '=', opts.hostModule],
        ['Name', '=', opts.name],
      ],
    } as any,
    { fields: ['Id', 'ResId'], limit: 1 } as any
  );
  const mappingId = String(existing?.[0]?.Id ?? '').trim();
  const modelId = await lookupMetaModelId(AUTH_APP, opts.modelName);
  if (!modelId) fail(`platform ACL catalog model auth.${opts.modelName} is missing`);
  const mappingValues = {
    Application: AUTH_APP,
    ModelId: modelId,
    ModelName: opts.modelName,
    ResId: opts.resId,
    NoUpdate: false,
  };
  if (mappingId) {
    await MetaModelData.UpdateById(mappingId, mappingValues as any);
    return;
  }
  try {
    await MetaModelData.Create({
      ...mappingValues,
      Module: opts.hostModule,
      Name: opts.name,
    } as any);
  } catch (err) {
    const raced = await MetaModelData.Search(
      {
        And: [
          ['Module', '=', opts.hostModule],
          ['Name', '=', opts.name],
        ],
      } as any,
      { fields: ['Id'], limit: 1 } as any
    );
    const racedId = String(raced?.[0]?.Id ?? '').trim();
    if (!racedId) throw err;
    await MetaModelData.UpdateById(racedId, mappingValues as any);
  }
}

async function upsertFieldGrant(opts: {
  host: HostTarget;
  roleId: string;
  xmlName: string;
  modelId: string;
  op: 'read' | 'write';
  allow: boolean;
}): Promise<void> {
  const xmlId = `${opts.host.moduleName}.${opts.xmlName}`;
  const existingId = String((await MetaModelData.RefOrNull(xmlId)) ?? '').trim();
  const values = {
    RoleId: opts.roleId,
    MetaApplicationId: null,
    MetaModelId: opts.modelId,
    MetaFieldId: null,
    Op: opts.op,
    Allow: opts.allow,
  };
  if (existingId) {
    const live = await RoleFieldRule.Search(['Id', '=', existingId] as any, { fields: ['Id'], limit: 1 } as any);
    if (live?.[0]?.Id) {
      await RoleFieldRule.UpdateById(existingId, values as any);
      await ensureMapping({
        hostModule: opts.host.moduleName,
        name: opts.xmlName,
        modelName: 'RoleFieldRule',
        resId: existingId,
      });
      return;
    }
  }
  const created = await RoleFieldRule.Create(values as any, ['Id'] as any);
  const resId = String((created as { Id?: unknown })?.Id ?? '').trim();
  if (!resId) fail(`platform ACL field grant ${xmlId} create returned no id`);
  await ensureMapping({
    hostModule: opts.host.moduleName,
    name: opts.xmlName,
    modelName: 'RoleFieldRule',
    resId,
  });
}

async function upsertMethodGrant(opts: {
  host: HostTarget;
  roleId: string;
  xmlName: string;
  serviceId: string;
  allow: boolean;
}): Promise<void> {
  const xmlId = `${opts.host.moduleName}.${opts.xmlName}`;
  const existingId = String((await MetaModelData.RefOrNull(xmlId)) ?? '').trim();
  const values = {
    RoleId: opts.roleId,
    MetaApplicationId: null,
    MetaModelId: null,
    MetaServiceId: opts.serviceId,
    Allow: opts.allow,
  };
  if (existingId) {
    const live = await RoleMethodAccess.Search(['Id', '=', existingId] as any, { fields: ['Id'], limit: 1 } as any);
    if (live?.[0]?.Id) {
      await RoleMethodAccess.UpdateById(existingId, values as any);
      await ensureMapping({
        hostModule: opts.host.moduleName,
        name: opts.xmlName,
        modelName: 'RoleMethodAccess',
        resId: existingId,
      });
      return;
    }
  }
  const created = await RoleMethodAccess.Create(values as any, ['Id'] as any);
  const resId = String((created as { Id?: unknown })?.Id ?? '').trim();
  if (!resId) fail(`platform ACL method grant ${xmlId} create returned no id`);
  await ensureMapping({
    hostModule: opts.host.moduleName,
    name: opts.xmlName,
    modelName: 'RoleMethodAccess',
    resId,
  });
}

async function sweepStaleHostGrants(hostModule: string, desired: Set<string>): Promise<void> {
  const rows = await MetaModelData.Search(['Module', '=', hostModule] as any, {
    fields: ['Id', 'Name', 'ResId', 'ModelName'],
    limit: 5000,
  } as any);
  for (const row of rows || []) {
    const name = String((row as { Name?: unknown }).Name ?? '').trim();
    if (!isPlatformAclXmlName(name) || desired.has(name)) continue;
    const resId = String((row as { ResId?: unknown }).ResId ?? '').trim();
    const modelName = String((row as { ModelName?: unknown }).ModelName ?? '').trim();
    if (resId && modelName === 'RoleFieldRule') {
      await RoleFieldRule.Delete(['Id', '=', resId] as any);
    } else if (resId && modelName === 'RoleMethodAccess') {
      await RoleMethodAccess.Delete(['Id', '=', resId] as any);
    }
    const mappingId = String((row as { Id?: unknown }).Id ?? '').trim();
    if (mappingId) await MetaModelData.Delete(['Id', '=', mappingId] as any);
  }
}

async function materializeHost(host: HostTarget, roleIds: Map<string, string>): Promise<void> {
  const desired = new Set<string>();

  for (const tmpl of PLATFORM_ACL_FIELD_TEMPLATES) {
    const modelId = await lookupMetaModelId(host.application, tmpl.modelName);
    if (!modelId) continue;
    const xmlName = platformAclFieldXmlName(tmpl.role.key, tmpl.modelName, tmpl.op);
    desired.add(xmlName);
    const roleId = roleIds.get(tmpl.role.xmlId);
    if (!roleId) fail(`platform ACL role ${tmpl.role.xmlId} is missing`);
    await upsertFieldGrant({
      host,
      roleId,
      xmlName,
      modelId,
      op: tmpl.op,
      allow: tmpl.allow,
    });
  }

  for (const tmpl of PLATFORM_ACL_METHOD_TEMPLATES) {
    const modelId = await lookupMetaModelId(host.application, tmpl.modelName);
    if (!modelId) continue;
    const roleId = roleIds.get(tmpl.role.xmlId);
    if (!roleId) fail(`platform ACL role ${tmpl.role.xmlId} is missing`);
    for (const method of tmpl.methods) {
      const serviceId = await lookupMetaServiceId(modelId, method);
      if (!serviceId) {
        fail(`platform ACL service ${host.application}.${tmpl.modelName}/${method} is missing`);
      }
      const xmlName = platformAclMethodXmlName(tmpl.role.key, tmpl.modelName, method);
      desired.add(xmlName);
      await upsertMethodGrant({
        host,
        roleId,
        xmlName,
        serviceId,
        allow: tmpl.allow,
      });
    }
  }

  await sweepStaleHostGrants(host.moduleName, desired);
}

/**
 * Expand platform ACL templates onto host MetaModel / MetaService rows and
 * register host-owned xml_ids so uninstall can cascade through meta_model_data.
 */
export async function materializePlatformAcl(req?: MaterializePlatformAclReq | null): Promise<void> {
  await withPermissionGraphBypass(async () => {
    const hosts = await resolveHosts(req);
    const roleIds = new Map<string, string>();
    for (const tmpl of [...PLATFORM_ACL_FIELD_TEMPLATES, ...PLATFORM_ACL_METHOD_TEMPLATES]) {
      if (roleIds.has(tmpl.role.xmlId)) continue;
      roleIds.set(tmpl.role.xmlId, await resolveRoleId(tmpl.role.xmlId));
    }
    for (const host of hosts) {
      await materializeHost(host, roleIds);
    }
  });
}
