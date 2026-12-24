// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getCurrentReq, getOrInitReqServiceState, memoizeInReqState } from '@/core/service/api/context';
import { condition } from '@/core/service/api/query';
import type { UntypedQueryCondition } from '@/core/service/api/query';
import { createServiceByModel } from '@/core/service/rpc';
import type { ConditionEnvelope, RecordRuleOp } from '@/core/service/api/authz';
import type MetaApplicationModel from '@/meta/service/models/application';
import type MetaFieldModel from '@/meta/service/models/field';
import type MetaModelModel from '@/meta/service/models/model';
import RoleRecordRule from '../role_record_rule';
import type { RoleRecordRuleKind } from '../role_record_rule';
import { maybeId, withPermissionGraphBypass } from './_authz_shared';

const MetaApplication = createServiceByModel<typeof MetaApplicationModel>('meta.MetaApplication');
const MetaField = createServiceByModel<typeof MetaFieldModel>('meta.MetaField');
const MetaModel = createServiceByModel<typeof MetaModelModel>('meta.MetaModel');

type RoleScope = { global: boolean; companies: string[] };

const PERM_FIELD_BY_OP: Record<RecordRuleOp, keyof RoleRecordRule> = {
  read: 'PermRead',
  write: 'PermWrite',
  create: 'PermCreate',
  delete: 'PermDelete',
};

export type RecordRuleEvalInput = {
  appName: string;
  modelName: string;
  hasCompany: boolean;
  opValue: RecordRuleOp;
  roleIds: string[];
  roleScopesById: Record<string, RoleScope>;
};

function getRecordRuleReqState(): Record<string, unknown> | undefined {
  const req = getCurrentReq();
  return req ? getOrInitReqServiceState(req) : undefined;
}

function buildRecordRuleMetaCacheKey(appName: string, modelName: string): string {
  return `recordRuleMeta::${String(appName || '').trim()}::${String(modelName || '').trim()}`;
}

async function resolveRecordRuleMetaCached(
  appName: string,
  modelName: string
): Promise<{ irApplicationId: string; modelHit: { Id?: string; CompanyField?: string } | undefined; modelId: string }> {
  const state = getRecordRuleReqState();
  const key = buildRecordRuleMetaCacheKey(appName, modelName);
  return await memoizeInReqState(state, key, async () => {
    const [appRows, modelRows] = await Promise.all([
      MetaApplication.Search(['Name', '=', appName], { fields: ['Id'], limit: 1 }),
      MetaModel.Search(
        { And: [['Application', '=', appName], ['Name', '=', modelName]] },
        { fields: ['Id', 'CompanyField'], limit: 1 }
      ),
    ]);
    const irApplicationId = String(appRows?.[0]?.Id || '').trim();
    const modelHit = modelRows?.[0];
    const modelId = String(modelHit?.Id || '').trim();
    return { irApplicationId, modelHit, modelId };
  });
}

type CompanyGateMode = {
  enabled: boolean;
  reason?: string;
  ownershipField?: string;
  /** Isolated model with broken ownership metadata → deny-all (fail-closed). */
  denyAll?: boolean;
};

async function computeCompanyGateMode(
  modelId: string,
  companyField: string | undefined,
  hasCompany: boolean
): Promise<CompanyGateMode> {
  if (!hasCompany) return { enabled: false, reason: 'no_company_context' };
  const ownershipField = String(companyField ?? '').trim();
  if (!ownershipField) return { enabled: false, reason: 'model_not_company_isolated' };

  const req = getCurrentReq();
  const state = req ? getOrInitReqServiceState(req) : undefined;
  const key = `companyGateMode::${modelId}::${ownershipField}`;
  return await memoizeInReqState(state, key, async (): Promise<CompanyGateMode> => {
    try {
      const hasOwnershipField =
        Number(
          await MetaField.Count({
            And: [
              ['ModelId', '=', modelId],
              ['Name', '=', ownershipField],
            ],
          })
        ) > 0;
      if (!hasOwnershipField) {
        // Isolated model missing its ownership column: do not drop the company boundary.
        return { enabled: false, denyAll: true, reason: 'company_isolated_missing_ownership_field' };
      }

      return { enabled: true, ownershipField };
    } catch {
      return { enabled: false, denyAll: true, reason: 'meta_company_gate_error' };
    }
  });
}

/** @internal Exported for unit tests covering defensive empty-ownership gate. */
export function buildCompanyGateExpr(
  scope: RoleScope,
  companyGate: { enabled: boolean; ownershipField?: string }
): UntypedQueryCondition | null {
  if (!companyGate.enabled) return null;
  const ownershipField = String(companyGate.ownershipField ?? '').trim();
  if (!ownershipField) return null;
  const ids = scope.companies || [];
  // Everyone rules (RoleId null) stay ungated; global role grants use the user's company set.
  if (scope.global && ids.length === 0) return null;
  return {
    Or: [
      [ownershipField, 'in', ids],
      [ownershipField, 'is', null],
    ],
  };
}

function assertKind(raw: unknown): RoleRecordRuleKind {
  // Nullish Kind is treated as grant; empty/unrecognized values fail closed.
  if (raw == null) return 'grant';
  const kind = String(raw).trim().toLowerCase();
  if (kind === 'restrict') return 'restrict';
  if (kind === 'grant') return 'grant';
  throw new Error("invalid RoleRecordRule Kind: must be 'grant' or 'restrict'");
}

function isTrueCondition(cond: unknown): boolean {
  if (cond === undefined || cond === null) return true;
  if (Array.isArray(cond) && cond.length === 0) return true;
  if (typeof cond === 'string' && !String(cond).trim()) return true;
  if (typeof cond === 'object' && !Array.isArray(cond)) {
    const keys = Object.keys(cond as object);
    if (keys.length === 0) return true;
    if (keys.length === 1) {
      const key = keys[0];
      const val = (cond as Record<string, unknown>)[key];
      if ((key === 'And' || key === 'Or') && Array.isArray(val) && val.length === 0) return true;
    }
  }
  return false;
}

/** Leaf tuple `[field, op, value]` (not a domain list of terms). */
function isConditionLeaf(cond: unknown): cond is UntypedQueryCondition {
  return (
    Array.isArray(cond) &&
    cond.length === 3 &&
    typeof cond[0] === 'string' &&
    String(cond[0]).trim() !== '' &&
    typeof cond[1] === 'string' &&
    String(cond[1]).trim() !== ''
  );
}

/**
 * Coerce stored RoleRecordRule.Condition into repository tree shape.
 * Legacy domain lists `[[field, op, val], ...]` become `{ And: [...] }` (or a single leaf).
 */
function coerceStoredRuleCondition(cond: unknown): UntypedQueryCondition | null {
  if (isTrueCondition(cond)) return null;
  if (isConditionLeaf(cond)) return cond;
  if (Array.isArray(cond) && cond.length > 0) {
    const parts: UntypedQueryCondition[] = [];
    for (const term of cond) {
      const next = coerceStoredRuleCondition(term);
      if (next != null) parts.push(next);
    }
    if (parts.length === 0) return null;
    if (parts.length === 1) return parts[0];
    return { And: parts };
  }
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const keys = Object.keys(cond as object);
    if (keys.length === 1 && (keys[0] === 'And' || keys[0] === 'Or')) {
      return cond as UntypedQueryCondition;
    }
  }
  return cond as UntypedQueryCondition;
}

function ruleAudienceScope(roleId: string, roleScopesById: Record<string, RoleScope>): RoleScope {
  if (!roleId) {
    // Everyone rules (RoleId null): no role-company gate; companyFilter stays orthogonal if added later.
    return { global: true, companies: [] };
  }
  const mapped = roleScopesById?.[roleId];
  if (mapped) return mapped;
  // Missing scope for a concrete role: deny-leaning (empty company gate) rather than global.
  return { global: false, companies: [] };
}

type RecordRuleEvalRow = Pick<RoleRecordRule, 'Id' | 'RoleId' | 'Kind' | 'Condition' | 'MetaModelId' | 'MetaApplicationId'>;

function buildRuleExpr(
  rule: Partial<RecordRuleEvalRow>,
  companyGate: { enabled: boolean; ownershipField?: string },
  roleScopesById: Record<string, RoleScope>
): UntypedQueryCondition | null {
  const roleId = maybeId(rule?.RoleId) || '';
  const scope = ruleAudienceScope(roleId, roleScopesById);
  const gate = buildCompanyGateExpr(scope, companyGate);
  const cond = coerceStoredRuleCondition(rule?.Condition);
  if (cond == null) {
    return gate; // null ⇒ unconstrained TRUE for this rule
  }
  if (!gate) return cond;
  return { And: [gate, cond] };
}

function orMerge(exprs: UntypedQueryCondition[]): UntypedQueryCondition {
  if (exprs.length === 1) return exprs[0];
  return { Or: exprs };
}

/**
 * Core RecordRule evaluation:
 * matching Kind=grant → OR; Kind=restrict → AND onto grants; no grant ⇒ DENY.
 * RoleId null = everyone; all matching scopes participate (no pick-one).
 *
 * Permission-graph reads run under bypass so direct callers (e.g. document owner
 * auth) are not blocked by deny-default on RoleRecordRule itself. Repository
 * entry already wraps GetRecordRuleCondition in record-rule bypass; this keeps
 * both paths consistent.
 */
export async function evaluateRecordRuleCondition(input: RecordRuleEvalInput): Promise<ConditionEnvelope> {
  return await withPermissionGraphBypass(async () => {
    const { irApplicationId, modelHit, modelId } = await resolveRecordRuleMetaCached(input.appName, input.modelName);
    if (!modelId) return { kind: 'false', reason: 'model_not_found' };

    const companyGate = await computeCompanyGateMode(modelId, modelHit?.CompanyField, input.hasCompany);
    if (companyGate.denyAll) {
      return { kind: 'false', reason: companyGate.reason };
    }
    const permField = PERM_FIELD_BY_OP[input.opValue];
    if (!permField) {
      return { kind: 'false', reason: 'unknown_perm_field' };
    }
    const roleIds = (input.roleIds || []).map(id => String(id || '').trim()).filter(Boolean);

    const scopeOr: UntypedQueryCondition[] = [
      {
        And: [
          ['MetaModelId', '=', modelId],
          ['MetaApplicationId', 'is', null],
        ],
      },
      ...(irApplicationId
        ? [
            {
              And: [
                ['MetaModelId', 'is', null],
                ['MetaApplicationId', '=', irApplicationId],
              ],
            } satisfies UntypedQueryCondition,
          ]
        : []),
      {
        And: [
          ['MetaModelId', 'is', null],
          ['MetaApplicationId', 'is', null],
        ],
      },
    ];

    // Audience: everyone (RoleId null) OR any of the caller's effective roles.
    const audienceOr: UntypedQueryCondition[] = [['RoleId', 'is', null]];
    if (roleIds.length > 0) {
      audienceOr.push(['RoleId', 'in', roleIds]);
    }

    const RULE_FETCH_LIMIT = 5000;
    const allRules = await RoleRecordRule.Search(
      condition<RoleRecordRule>({
        And: [{ Or: audienceOr }, [permField, '=', true], { Or: scopeOr }],
      }),
      { fields: ['Id', 'RoleId', 'Kind', 'Condition', 'MetaModelId', 'MetaApplicationId'], limit: RULE_FETCH_LIMIT + 1 }
    );

    if ((allRules || []).length > RULE_FETCH_LIMIT) {
      // Fail closed: omitted restrict rows would otherwise silently widen access.
      console.error(
        `RoleRecordRule evaluation truncated for ${input.appName}.${input.modelName} op=${input.opValue}: matched >${RULE_FETCH_LIMIT} rows`
      );
      return { kind: 'false', reason: `record_rule_truncated_${input.opValue}_deny` };
    }

    const grantExprs: UntypedQueryCondition[] = [];
    const restrictExprs: UntypedQueryCondition[] = [];
    const hitRuleIds: string[] = [];
    let hasUnconstrainedGrant = false;

    for (const r of allRules || []) {
      const rModelId = maybeId(r.MetaModelId);
      const rAppId = maybeId(r.MetaApplicationId);
      const modelScoped = rModelId === modelId && !rAppId;
      const appScoped = !rModelId && !!irApplicationId && rAppId === irApplicationId;
      const globalScoped = !rModelId && !rAppId;
      if (!modelScoped && !appScoped && !globalScoped) continue;

      const kind = assertKind(r.Kind);
      const expr = buildRuleExpr(r, companyGate, input.roleScopesById || {});
      const ruleId = String(r?.Id || '').trim();
      if (kind === 'restrict') {
        if (expr != null) {
          restrictExprs.push(expr);
          if (ruleId) hitRuleIds.push(ruleId);
        }
        // Unconstrained restrict (TRUE) is a no-op AND — skip.
        continue;
      }

      if (expr == null) {
        hasUnconstrainedGrant = true;
        if (ruleId) hitRuleIds.push(ruleId);
        continue;
      }
      grantExprs.push(expr);
      if (ruleId) hitRuleIds.push(ruleId);
    }

    const uniqueHitRuleIds = Array.from(new Set(hitRuleIds)).sort();
    const hasGrant = hasUnconstrainedGrant || grantExprs.length > 0;
    if (!hasGrant) {
      return { kind: 'false', reason: `no_grant_${input.opValue}_deny`, hitRuleIds: uniqueHitRuleIds };
    }

    const parts: UntypedQueryCondition[] = [];
    if (!hasUnconstrainedGrant) {
      parts.push(orMerge(grantExprs));
    }
    // Unconstrained grant ⇒ grant domain is TRUE; only restricts (if any) remain.
    for (const r of restrictExprs) {
      parts.push(r);
    }

    if (parts.length === 0) {
      return { kind: 'true', reason: 'grant_unconstrained', hitRuleIds: uniqueHitRuleIds };
    }
    if (parts.length === 1) {
      return {
        kind: 'expr',
        expr: parts[0],
        reason: restrictExprs.length ? 'grant_and_restrict' : 'grant_domain',
        hitRuleIds: uniqueHitRuleIds,
      };
    }
    // parts.length > 1 ⇒ AND-compose (never call a 1-element helper).
    return { kind: 'expr', expr: { And: parts }, reason: 'grant_or_and_restricts', hitRuleIds: uniqueHitRuleIds };
  });
}
