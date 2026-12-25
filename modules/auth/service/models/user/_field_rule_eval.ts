// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createServiceByModel } from '@/core/service/rpc';
import { getCurrentReq, getOrInitReqServiceState, memoizeInReqState } from '@/core/service/api/context';
import { condition } from '@/core/service/api/query';
import type { UntypedQueryCondition } from '@/core/service/api/query';
import { newAuthError, AuthErrCode, GrpcCode } from '../../error';
import { _t } from '../../i18n';
import RoleFieldRule from '../role_field_rule';
import type MetaApplicationModel from '@/meta/service/models/application';
import type MetaFieldModel from '@/meta/service/models/field';
import type MetaModelModel from '@/meta/service/models/model';
import { normalizeRefId } from '@/core/service/utils/normalization';
import { withPermissionGraphBypass } from './_authz_shared';
import { groupRowsByRoleId } from './_pack_eval';
import { MetadataStorage } from '@/core/service/api/metadata';

const MetaApplication = createServiceByModel<typeof MetaApplicationModel>('meta.MetaApplication');
const MetaField = createServiceByModel<typeof MetaFieldModel>('meta.MetaField');
const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');

function assertFieldOp(v: unknown): 'read' | 'write' {
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (s === 'read' || s === 'write') return s;
  throw new Error(`invalid field rule Op: expected 'read'|'write', got ${JSON.stringify(v)}`);
}

function assertFieldAllow(v: unknown): boolean {
  if (v === true || v === false) return v;
  if (v === 1 || v === 0) return Boolean(v);
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new Error(`invalid field rule Allow: expected boolean, got ${JSON.stringify(v)}`);
}

const SYSTEM_FIELDS = new Set(['Id', 'CreatedAt', 'UpdatedAt', 'DeletedAt', 'DisplayName']);

export type FieldRuleEvalInput = {
  appName: string;
  modelName: string;
  modelFullName: string;
  roleIds: string[];
};

export type FieldRuleEvalResult = {
  denyReadFields: string[];
  denyWriteFields: string[];
  reason: string;
  hitRuleIds?: string[];
};

type FieldRuleDecision = {
  __rid?: string;
  irApp: string | null;
  irModel: string | null;
  irField: string | null;
  op: 'read' | 'write';
  allow: boolean;
};

/** Projected RoleFieldRule.Search row used by field-rule evaluation. */
type RoleFieldRuleEvalRow = {
  Id?: unknown;
  RoleId?: unknown;
  MetaApplicationId?: unknown;
  MetaModelId?: unknown;
  MetaFieldId?: unknown;
  Op?: unknown;
  Allow?: unknown;
};

type FieldRuleEvalMaterial = {
  applicationId: string;
  modelId: string;
  fieldNames: string[];
  fieldNameById: Map<string, string>;
  fieldIdSet: Set<string>;
  roleIds: string[];
  rules: RoleFieldRuleEvalRow[];
};

function getFieldRuleReqState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? getOrInitReqServiceState(req) : undefined;
}

function buildFieldRuleMetaCacheKey(type: 'app' | 'model', appName: string, modelName?: string): string {
  return `fieldRuleMeta::${type}::${String(appName || '').trim()}::${String(modelName || '').trim()}`;
}

/**
 * Resolve meta application id by name (unique live row).
 */
async function resolveApplicationId(appName: string): Promise<string> {
  const state = getFieldRuleReqState();
  const key = buildFieldRuleMetaCacheKey('app', appName);
  return await memoizeInReqState(state, key, async () => {
    const rows = await MetaApplication.Search(['Name', '=', appName], {
      fields: ['Id'],
      limit: 1,
    });
    return String(rows?.[0]?.Id || '').trim();
  });
}

/**
 * Resolve the unique live meta model id for (application, name).
 */
async function resolveModelId(appName: string, modelName: string): Promise<string> {
  const state = getFieldRuleReqState();
  const key = buildFieldRuleMetaCacheKey('model', appName, modelName);
  return await memoizeInReqState(state, key, async () => {
    const rows = await MetaModel.Search(
      { And: [['Application', '=', appName], ['Name', '=', modelName]] },
      { fields: ['Id'], limit: 1 }
    );
    return String(rows?.[0]?.Id || '').trim();
  });
}

function denyAllNonSystemFields(fieldNames: string[], reason: string, hitRuleIds?: string[]): FieldRuleEvalResult {
  const names = [...fieldNames].sort();
  return { denyReadFields: names, denyWriteFields: [...names], reason, hitRuleIds };
}

/**
 * Secret columns declared on the live model (`@Field({ secret: true })`).
 * Missing isolate metadata yields an empty list; repository merge still denies
 * secrets for interactive ORM on the owning app.
 */
function secretFieldNamesForModel(modelFullName: string, knownFieldNames: string[]): string[] {
  const meta = MetadataStorage.instance.findModelMetadataByFullName(modelFullName);
  if (!meta?.fields) return [];
  const known = new Set(knownFieldNames);
  const names: string[] = [];
  for (const [rawName, field] of meta.fields.entries()) {
    const name = String(rawName || '').trim();
    if (!name || SYSTEM_FIELDS.has(name) || !known.has(name)) continue;
    if (field?.secret === true) names.push(name);
  }
  names.sort();
  return names;
}

function withSecretFieldDenials(result: FieldRuleEvalResult, modelFullName: string, fieldNames: string[]): FieldRuleEvalResult {
  const secrets = secretFieldNamesForModel(modelFullName, fieldNames);
  if (!secrets.length) return result;
  const denyRead = new Set(result.denyReadFields || []);
  const denyWrite = new Set(result.denyWriteFields || []);
  for (const name of secrets) {
    denyRead.add(name);
    denyWrite.add(name);
  }
  return {
    ...result,
    denyReadFields: Array.from(denyRead).sort(),
    denyWriteFields: Array.from(denyWrite).sort(),
  };
}

/**
 * Core FieldRule evaluation: resolve meta, load rules, decide per role, then union.
 *
 * Deny-by-default: no matching allow ⇒ field enters deny lists.
 * Pack-internal: more-specific scope wins; same-scope deny-wins; read-deny ⇒ write-deny.
 * Person-level: any role allow on a field/dimension opens that field.
 * If person read stays denied, write is forced deny.
 * `@Field({ secret: true })` columns stay denied for every role after the union.
 *
 * Permission-graph reads (meta + RoleFieldRule) run under bypass — same need as
 * evaluateRecordRuleCondition wrapping RoleRecordRule.Search. In-memory partition
 * and per-field decisions run outside bypass.
 */
export async function evaluateFieldRules(input: FieldRuleEvalInput): Promise<FieldRuleEvalResult> {
  const loaded = await withPermissionGraphBypass(async () => loadFieldRuleEvalMaterial(input));
  if (loaded.kind === 'early') {
    return withSecretFieldDenials(loaded.result, input.modelFullName, loaded.fieldNames || []);
  }
  return withSecretFieldDenials(decideFieldRulesFromMaterial(loaded.material), input.modelFullName, loaded.material.fieldNames);
}

async function loadFieldRuleEvalMaterial(
  input: FieldRuleEvalInput
): Promise<
  | { kind: 'early'; result: FieldRuleEvalResult; fieldNames: string[] }
  | { kind: 'decide'; material: FieldRuleEvalMaterial }
> {
  const [applicationId, modelId] = await Promise.all([
    resolveApplicationId(input.appName),
    resolveModelId(input.appName, input.modelName),
  ]);
  if (!modelId) {
    throw newAuthError({
      code: AuthErrCode.VALIDATION_FAILED,
      message: _t('Model does not exist', { scope: 'service/models/user/_field_rule_eval' }),
    })
      .withGrpcCode(GrpcCode.InvalidArgument)
      .withMetadata({ model: input.modelFullName });
  }

  // Load meta fields (needed for deny-all early exits and per-field decisions).
  const fields = await MetaField.Search(['ModelId', '=', modelId], { fields: ['Id', 'Name'], limit: 5000 });
  const fieldNameById = new Map<string, string>();
  const fieldIdsByName = new Map<string, string[]>();
  const fieldIdSet = new Set<string>();
  for (const f of fields || []) {
    const id = String(f?.Id || '').trim();
    const name = String(f?.Name || '').trim();
    if (!id || !name) continue;
    if (SYSTEM_FIELDS.has(name)) continue;
    fieldNameById.set(id, name);
    if (!fieldIdSet.has(id)) fieldIdSet.add(id);
    const xs = fieldIdsByName.get(name) || [];
    xs.push(id);
    fieldIdsByName.set(name, xs);
  }

  const fieldNames = Array.from(fieldIdsByName.keys()).sort();

  if (fieldIdsByName.size === 0) {
    // Nothing to deny (system fields are never listed).
    return {
      kind: 'early',
      result: { denyReadFields: [], denyWriteFields: [], reason: 'no_fields_deny_by_default' },
      fieldNames,
    };
  }

  if (input.roleIds.length === 0) {
    return { kind: 'early', result: denyAllNonSystemFields(fieldNames, 'no_roles_deny_by_default'), fieldNames };
  }

  // Load rules
  const scopeOr: UntypedQueryCondition[] = [
    {
      And: [
        ['MetaModelId', '=', modelId],
        ['MetaFieldId', 'in', Array.from(fieldIdSet)],
        ['MetaApplicationId', 'is', null],
      ],
    },
    {
      And: [
        ['MetaModelId', '=', modelId],
        ['MetaFieldId', 'is', null],
        ['MetaApplicationId', 'is', null],
      ],
    },
  ];
  if (applicationId) {
    scopeOr.push({
      And: [
        ['MetaApplicationId', '=', applicationId],
        ['MetaModelId', 'is', null],
        ['MetaFieldId', 'is', null],
      ],
    });
  }
  scopeOr.push({
    And: [
      ['MetaApplicationId', 'is', null],
      ['MetaModelId', 'is', null],
      ['MetaFieldId', 'is', null],
    ],
  });

  const rules = (await RoleFieldRule.Search(
    condition({
      And: [['RoleId', 'in', input.roleIds], { Or: scopeOr }],
    }),
    {
      fields: ['Id', 'RoleId', 'MetaApplicationId', 'MetaModelId', 'MetaFieldId', 'Op', 'Allow'],
      limit: 5000,
    }
  )) as RoleFieldRuleEvalRow[] | null | undefined;

  if (!rules || rules.length === 0) {
    return { kind: 'early', result: denyAllNonSystemFields(fieldNames, 'no_field_rules_deny_by_default'), fieldNames };
  }

  return {
    kind: 'decide',
    material: {
      applicationId,
      modelId,
      fieldNames,
      fieldNameById,
      fieldIdSet,
      roleIds: input.roleIds,
      rules,
    },
  };
}

function decidePackFieldRules(
  material: FieldRuleEvalMaterial,
  rules: RoleFieldRuleEvalRow[]
): { readAllow: Set<string>; writeAllow: Set<string>; hitRuleIds: string[] } {
  const { applicationId, modelId, fieldNames, fieldNameById, fieldIdSet } = material;

  // Partition by scope
  const fieldRulesByFieldName = new Map<string, FieldRuleDecision[]>();
  const modelRules: FieldRuleDecision[] = [];
  const appRules: FieldRuleDecision[] = [];
  const globalRules: FieldRuleDecision[] = [];

  for (const r of rules || []) {
    const rid = String(r?.Id ?? '').trim();
    // RoleFieldRule.Search projects PascalCase ClientModel keys only.
    const irApp = normalizeRefId(r.MetaApplicationId);
    const irModel = normalizeRefId(r.MetaModelId);
    const irField = normalizeRefId(r.MetaFieldId);
    const op = assertFieldOp(r.Op);
    const allow = assertFieldAllow(r.Allow);

    const rule: FieldRuleDecision = { irApp, irModel, irField, op, allow };
    if (rid) rule.__rid = rid;

    const isField = irField != null && irModel != null && irApp == null;
    const isModel = irField == null && irModel != null && irApp == null;
    const isApp = irField == null && irModel == null && irApp != null;
    const isGlobal = irField == null && irModel == null && irApp == null;

    if (isField) {
      if (!fieldIdSet.has(irField)) continue;
      if (irModel !== modelId) continue;
      const fieldName = fieldNameById.get(irField);
      if (!fieldName) continue;
      const xs = fieldRulesByFieldName.get(fieldName) || [];
      xs.push(rule);
      fieldRulesByFieldName.set(fieldName, xs);
    } else if (isModel) {
      if (irModel !== modelId) continue;
      modelRules.push(rule);
    } else if (isApp) {
      if (!applicationId || irApp !== applicationId) continue;
      appRules.push(rule);
    } else if (isGlobal) {
      globalRules.push(rule);
    }
  }

  function decideInScope(xs: FieldRuleDecision[], dim: 'read' | 'write'): 'allow' | 'deny' | undefined {
    let hasAllow = false;
    for (const r of xs || []) {
      if (r.op !== dim) continue;
      if (!r.allow) return 'deny';
      hasAllow = true;
    }
    return hasAllow ? 'allow' : undefined;
  }

  function decideEffective(fieldName: string, dim: 'read' | 'write'): 'allow' | 'deny' {
    // Field > MetaModel > Application > Global
    const buckets: FieldRuleDecision[][] = [
      fieldRulesByFieldName.get(fieldName) || [],
      modelRules,
      appRules,
      globalRules,
    ];
    for (const b of buckets) {
      const d = decideInScope(b, dim);
      if (d) return d;
    }
    return 'deny';
  }

  const readAllow = new Set<string>();
  const writeAllow = new Set<string>();
  for (const name of fieldNames) {
    const readDecision = decideEffective(name, 'read');
    let writeDecision = decideEffective(name, 'write');
    // read-deny ⇒ write-deny (cannot write what you cannot read).
    if (readDecision === 'deny') writeDecision = 'deny';
    if (readDecision === 'allow') readAllow.add(name);
    if (writeDecision === 'allow') writeAllow.add(name);
  }

  const hitRuleIds = Array.from(
    new Set(
      [...Array.from(fieldRulesByFieldName.values()).flat(), ...modelRules, ...appRules, ...globalRules]
        .map(r => String(r.__rid ?? '').trim())
        .filter(Boolean)
    )
  ).sort();

  return { readAllow, writeAllow, hitRuleIds };
}

function decideFieldRulesFromMaterial(material: FieldRuleEvalMaterial): FieldRuleEvalResult {
  const byRole = groupRowsByRoleId(material.rules, material.roleIds);
  const readAllow = new Set<string>();
  const writeAllow = new Set<string>();
  const hit = new Set<string>();
  for (const roleId of material.roleIds) {
    const pack = decidePackFieldRules(material, byRole.get(roleId) || []);
    for (const name of pack.readAllow) readAllow.add(name);
    for (const name of pack.writeAllow) writeAllow.add(name);
    for (const id of pack.hitRuleIds) hit.add(id);
  }

  const denyReadFields: string[] = [];
  const denyWriteFields: string[] = [];
  for (const name of material.fieldNames) {
    const readDenied = !readAllow.has(name);
    // Person read-deny ⇒ write-deny after the allow union.
    const writeDenied = readDenied || !writeAllow.has(name);
    if (readDenied) denyReadFields.push(name);
    if (writeDenied) denyWriteFields.push(name);
  }
  denyReadFields.sort();
  denyWriteFields.sort();

  return { denyReadFields, denyWriteFields, reason: 'ok', hitRuleIds: Array.from(hit).sort() };
}
