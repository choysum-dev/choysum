// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Synthetic Application → Model → rule-kind catalog for Role Form data rules.
 * MetaModel.Application is the application name string, not MetaApplication.Id.
 */

export type RoleDataRuleKind = 'record' | 'field' | 'method';

export type RoleDataRulesScope = 'global' | 'application' | 'model';

/** Kind leaf that drives the right-hand O2M and Add prefill. */
export type RoleDataRulesLeaf = {
  kind: RoleDataRuleKind;
  scope: RoleDataRulesScope;
  applicationId: string;
  modelId: string;
};

export type RoleDataRulesNode = {
  __id: string;
  __label: string;
  __leafKnown: boolean;
  children?: RoleDataRulesNode[];
  leaf?: RoleDataRulesLeaf;
};

export type RoleDataRulesCatalogLabels = {
  global: string;
  unassigned: string;
  record: string;
  field: string;
  method: string;
};

export type RoleDataRulesApplication = {
  Id?: unknown;
  Name?: unknown;
};

export type RoleDataRulesModel = {
  Id?: unknown;
  Name?: unknown;
  Application?: unknown;
  Abstract?: unknown;
};

/** Normalize ManyToOneId / string / { Id } values to a comparable id. */
export function refId(value: unknown): string {
  if (value == null || value === '') return '';
  if (typeof value === 'object') {
    const obj = value as { toEntity?: () => unknown; Id?: unknown };
    if (typeof obj.toEntity === 'function') return refId(obj.toEntity());
    if (obj.Id != null) return String(obj.Id).trim();
  }
  return String(value).trim();
}

function kindLeaves(
  scope: RoleDataRulesScope,
  applicationId: string,
  modelId: string,
  labels: RoleDataRulesCatalogLabels,
  keyPrefix: string,
): RoleDataRulesNode[] {
  const kinds: Array<{ kind: RoleDataRuleKind; label: string }> = [
    { kind: 'record', label: labels.record },
    { kind: 'field', label: labels.field },
    { kind: 'method', label: labels.method },
  ];
  return kinds.map(({ kind, label }) => ({
    __id: `kind:${kind}:${keyPrefix}`,
    __label: label,
    __leafKnown: true,
    leaf: { kind, scope, applicationId, modelId },
  }));
}

/**
 * Build Global + Application → Model trees with record/field/method leaves.
 * Abstract models are omitted. Models whose Application name matches no
 * MetaApplication land under an Unassigned root.
 */
export function buildRoleDataRulesCatalog(
  applications: RoleDataRulesApplication[],
  models: RoleDataRulesModel[],
  labels: RoleDataRulesCatalogLabels,
): RoleDataRulesNode[] {
  const apps = (applications || [])
    .map((row) => ({
      id: refId(row?.Id),
      name: String(row?.Name ?? '').trim(),
    }))
    .filter((row) => row.id)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const appByName = new Map<string, string>();
  for (const app of apps) {
    if (app.name) appByName.set(app.name, app.id);
  }

  const modelsByAppId = new Map<string, Array<{ id: string; name: string }>>();
  const unassigned: Array<{ id: string; name: string }> = [];
  for (const row of models || []) {
    if (row?.Abstract === true) continue;
    const id = refId(row?.Id);
    if (!id) continue;
    const name = String(row?.Name ?? '').trim() || id;
    const appName = String(row?.Application ?? '').trim();
    const appId = appName ? appByName.get(appName) : undefined;
    if (!appId) {
      unassigned.push({ id, name });
      continue;
    }
    const list = modelsByAppId.get(appId) || [];
    list.push({ id, name });
    modelsByAppId.set(appId, list);
  }

  const sortModels = (list: Array<{ id: string; name: string }>) =>
    list.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const roots: RoleDataRulesNode[] = [
    {
      __id: 'global',
      __label: labels.global,
      __leafKnown: false,
      children: kindLeaves('global', '', '', labels, 'global'),
    },
  ];

  for (const app of apps) {
    const modelNodes: RoleDataRulesNode[] = sortModels(modelsByAppId.get(app.id) || []).map((model) => ({
      __id: `model:${model.id}`,
      __label: model.name,
      __leafKnown: false,
      children: kindLeaves('model', app.id, model.id, labels, `model:${model.id}`),
    }));
    roots.push({
      __id: `app:${app.id}`,
      __label: app.name || app.id,
      __leafKnown: false,
      children: [
        ...kindLeaves('application', app.id, '', labels, `app:${app.id}`),
        ...modelNodes,
      ],
    });
  }

  if (unassigned.length) {
    roots.push({
      __id: 'unassigned',
      __label: labels.unassigned,
      __leafKnown: false,
      children: sortModels(unassigned).map((model) => ({
        __id: `model:${model.id}`,
        __label: model.name,
        __leafKnown: false,
        children: kindLeaves('model', '', model.id, labels, `model:${model.id}`),
      })),
    });
  }

  return roots;
}

/** Read a kind leaf from a tree node (or null for App/Model/Global groups). */
export function parseRoleDataRulesLeaf(node: unknown): RoleDataRulesLeaf | null {
  if (!node || typeof node !== 'object') return null;
  const leaf = (node as RoleDataRulesNode).leaf;
  if (!leaf || typeof leaf !== 'object') return null;
  const kind = leaf.kind;
  if (kind !== 'record' && kind !== 'field' && kind !== 'method') return null;
  return {
    kind,
    scope: leaf.scope === 'application' || leaf.scope === 'model' ? leaf.scope : 'global',
    applicationId: String(leaf.applicationId || ''),
    modelId: String(leaf.modelId || ''),
  };
}

function rowScopeIds(row: Record<string, any> | null | undefined): {
  applicationId: string;
  modelId: string;
} {
  return {
    applicationId: refId(row?.MetaApplicationId),
    modelId: refId(row?.MetaModelId),
  };
}

/**
 * Whether an O2M rule row belongs on the current kind leaf.
 * Logical-model-only rows (no Application / Model id) stay visible under Global
 * so they are not dropped from the Form collection view.
 */
export function matchesRoleDataRuleRow(
  row: Record<string, any> | null | undefined,
  leaf: RoleDataRulesLeaf | null,
): boolean {
  if (!leaf) return false;
  const { applicationId, modelId } = rowScopeIds(row);
  if (leaf.scope === 'global') return !applicationId && !modelId;
  if (leaf.scope === 'application') return applicationId === leaf.applicationId && !modelId;
  return modelId === leaf.modelId;
}

/** Prefill a new O2M row for the current kind leaf, plus kind-specific defaults. */
export function defaultRoleDataRuleRecord(
  leaf: RoleDataRulesLeaf | null,
  extras?: Record<string, any>,
): Record<string, any> {
  const row: Record<string, any> = { ...(extras || {}) };
  if (!leaf) return row;
  if (leaf.scope === 'application' && leaf.applicationId) {
    row.MetaApplicationId = leaf.applicationId;
  }
  if (leaf.scope === 'model' && leaf.modelId) {
    row.MetaModelId = leaf.modelId;
  }
  return row;
}
