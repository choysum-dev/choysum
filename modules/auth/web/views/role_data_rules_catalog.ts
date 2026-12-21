// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Synthetic catalog for Role Form data rules: one Data Rules root, global kind
 * leaves, then Application → Model → rule-kind leaves.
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
  catalog: string;
  unassigned: string;
  record: string;
  field: string;
  method: string;
  recordGlobal: string;
  fieldGlobal: string;
  methodGlobal: string;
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

export type RoleDataRulesService = {
  Id?: unknown;
  ModelId?: unknown;
  Name?: unknown;
};

/** Service id → owning model id, used to place service-scoped method rows. */
export type RoleDataRulesMatchContext = {
  serviceModelById?: ReadonlyMap<string, string> | Record<string, string>;
};

export type RoleDataRulesCollections = {
  record: Array<Record<string, any>>;
  field: Array<Record<string, any>>;
  method: Array<Record<string, any>>;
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
  const kinds: Array<{ kind: RoleDataRuleKind; label: string }> =
    scope === 'global'
      ? [
          { kind: 'record', label: labels.recordGlobal },
          { kind: 'field', label: labels.fieldGlobal },
          { kind: 'method', label: labels.methodGlobal },
        ]
      : [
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
 * Build one Data Rules root: global kind leaves, then Application → Model trees.
 * Abstract models are omitted. Models whose Application name matches no
 * MetaApplication land under an Unassigned group.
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

  const children: RoleDataRulesNode[] = [...kindLeaves('global', '', '', labels, 'global')];

  for (const app of apps) {
    const modelNodes: RoleDataRulesNode[] = sortModels(modelsByAppId.get(app.id) || []).map((model) => ({
      __id: `model:${model.id}`,
      __label: model.name,
      __leafKnown: false,
      children: kindLeaves('model', app.id, model.id, labels, `model:${model.id}`),
    }));
    children.push({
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
    children.push({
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

  return [
    {
      __id: 'catalog',
      __label: labels.catalog,
      __leafKnown: false,
      children,
    },
  ];
}

/** Read a kind leaf from a tree node (or null for catalog / App / Model groups). */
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
  serviceId: string;
} {
  return {
    applicationId: refId(row?.MetaApplicationId),
    modelId: refId(row?.MetaModelId),
    serviceId: refId(row?.MetaServiceId),
  };
}

function serviceModelId(
  serviceId: string,
  context?: RoleDataRulesMatchContext,
): string {
  if (!serviceId || !context?.serviceModelById) return '';
  const map = context.serviceModelById;
  if (map instanceof Map) return String(map.get(serviceId) || '').trim();
  return String((map as Record<string, string>)[serviceId] || '').trim();
}

/** Unique MetaService ids referenced by method-access rows. */
export function methodAccessServiceIds(
  rows: Array<Record<string, any>> | null | undefined,
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows || []) {
    const id = refId(row?.MetaServiceId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Index MetaService rows by id so method matching can hang services under models. */
export function buildServiceModelIndex(
  services: RoleDataRulesService[] | null | undefined,
): Map<string, string> {
  const index = new Map<string, string>();
  for (const row of services || []) {
    const id = refId(row?.Id);
    const modelId = refId(row?.ModelId);
    if (id && modelId) index.set(id, modelId);
  }
  return index;
}

/**
 * Whether an O2M rule row belongs on the current kind leaf.
 * Service-scoped method rows hang under the service's model leaf when the
 * catalog knows that model; otherwise they stay on Global.
 */
export function matchesRoleDataRuleRow(
  row: Record<string, any> | null | undefined,
  leaf: RoleDataRulesLeaf | null,
  context?: RoleDataRulesMatchContext,
): boolean {
  if (!leaf) return false;
  const { applicationId, modelId, serviceId } = rowScopeIds(row);
  if (leaf.kind === 'method' && serviceId) {
    const ownerModelId = serviceModelId(serviceId, context);
    if (ownerModelId) return leaf.scope === 'model' && leaf.modelId === ownerModelId;
    return leaf.scope === 'global' && !applicationId && !modelId;
  }
  if (leaf.scope === 'global') return !applicationId && !modelId;
  if (leaf.scope === 'application') return applicationId === leaf.applicationId && !modelId;
  return modelId === leaf.modelId;
}

function rowsForKind(
  collections: RoleDataRulesCollections,
  kind: RoleDataRuleKind,
): Array<Record<string, any>> {
  if (kind === 'record') return collections.record || [];
  if (kind === 'field') return collections.field || [];
  return collections.method || [];
}

/** Count matching rule rows for a catalog leaf, or the descendant sum for a group. */
export function countRoleDataRulesForNode(
  node: RoleDataRulesNode | null | undefined,
  collections: RoleDataRulesCollections,
  context?: RoleDataRulesMatchContext,
): number {
  if (!node) return 0;
  const leaf = parseRoleDataRulesLeaf(node);
  if (leaf) {
    return rowsForKind(collections, leaf.kind).filter((row) =>
      matchesRoleDataRuleRow(row, leaf, context),
    ).length;
  }
  let total = 0;
  for (const child of node.children || []) {
    total += countRoleDataRulesForNode(child, collections, context);
  }
  return total;
}

/**
 * Service grants are exclusive with Application / Model. Clear those ids once a
 * concrete service is chosen so the row can persist and stay on the model leaf.
 */
export function exclusiveMethodAccessScope(row: Record<string, any> | null | undefined): void {
  if (!row || !refId(row.MetaServiceId)) return;
  if (row.MetaApplicationId != null) row.MetaApplicationId = null;
  if (row.MetaModelId != null) row.MetaModelId = null;
}

/**
 * Prefill a new O2M row for the current kind leaf, plus kind-specific defaults.
 * Application / Model / Global scopes stay exclusive: only the matching id is set.
 */
export function defaultRoleDataRuleRecord(
  leaf: RoleDataRulesLeaf | null,
  extras?: Record<string, any>,
): Record<string, any> {
  const row: Record<string, any> = { ...(extras || {}) };
  if (!leaf) return row;
  row.MetaApplicationId = null;
  row.MetaModelId = null;
  if (leaf.kind !== 'record') {
    if (leaf.kind === 'method') row.MetaServiceId = null;
    if (leaf.kind === 'field') row.MetaFieldId = null;
  }
  if (leaf.scope === 'application' && leaf.applicationId) {
    row.MetaApplicationId = leaf.applicationId;
  }
  if (leaf.scope === 'model' && leaf.modelId) {
    row.MetaModelId = leaf.modelId;
  }
  return row;
}
