<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="role-data-rules-field flex h-full min-h-0 flex-col" data-testid="role-data-rules-field">
    <ChoyTreeLayout
      class="role-data-rules-field__layout h-full min-h-0 overflow-hidden rounded-md border border-border"
      storage-key="auth.Role.data-rules"
      auto-width-source="tree"
      :tree-width-nodes="treeWidthNodes"
    >
      <template #nav>
        <ChoyTree
          mode="select"
          density="nav"
          node-key="__id"
          :data="catalog"
          :props="treeProps"
          :loading="catalogLoading"
          :empty-text="_t('No applications')"
          :aria-label="_t('Service permission catalog')"
          :is-selectable="isCatalogNodeSelectable"
          :default-expanded-keys="catalogRootKeys"
          lazy
          :load="loadTreeChildren"
          v-model:selected-key="selectedKey"
          @select="onSelect"
        >
          <template #default="{ data }">
            <span class="role-data-rules-field__node flex w-full min-w-0 items-center gap-1.5">
              <span class="min-w-0 flex-1 truncate">{{ data?.__label }}</span>
              <span
                v-if="ruleCountForNode(data)"
                class="ml-auto inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-muted px-1 text-[10px] tabular-nums text-muted-foreground"
                data-testid="role-data-rules-count"
                data-tree-nav-trailing
              >{{ ruleCountForNode(data) }}</span>
            </span>
          </template>
        </ChoyTree>
      </template>

      <div
        ref="mainEl"
        class="role-data-rules-field__main flex h-full min-h-0 flex-col p-2"
        :class="activeLeaf ? 'overflow-hidden' : 'overflow-auto'"
      >
        <p
          v-if="!activeLeaf"
          class="mb-2 text-sm leading-relaxed text-foreground/70"
          data-testid="role-data-rules-pick-kind"
        >
          {{ _t('Select a record, field, or method leaf to edit rules for that scope.') }}
        </p>

        <div v-if="activeLeaf?.kind === 'record'" class="role-data-rules-field__pane min-h-0 min-w-0 flex-1">
          <ChoyOneToManyField
            :store="store"
            prop="RecordRules"
            hide-label
            :max-table-height="tableMaxHeight"
            :default-record="defaultRecordRule"
            :row-filter="recordRowFilter"
            :detail-to="false"
          >
            <ChoySelectionField :store="store" prop="RecordRules.Kind" />
            <ChoyJsonField :store="store" prop="RecordRules.Condition" :allow-array="true" popup />
            <ChoyBooleanField :store="store" prop="RecordRules.PermRead" />
            <ChoyBooleanField :store="store" prop="RecordRules.PermWrite" />
            <ChoyBooleanField :store="store" prop="RecordRules.PermCreate" />
            <ChoyBooleanField :store="store" prop="RecordRules.PermDelete" />
          </ChoyOneToManyField>
        </div>

        <div v-if="activeLeaf?.kind === 'field'" class="role-data-rules-field__pane min-h-0 min-w-0 flex-1">
          <ChoyOneToManyField
            :store="store"
            prop="FieldRules"
            hide-label
            :max-table-height="tableMaxHeight"
            :default-record="defaultFieldRule"
            :row-filter="fieldRowFilter"
            :detail-to="false"
          >
            <ChoyManyToOneIdField
              :store="store"
              prop="FieldRules.MetaFieldId"
              :empty-display="fieldEmptyDisplay"
              :readonly="fieldPickerReadonly"
              :condition="[fieldPickerCondition]"
            />
            <ChoySelectionField :store="store" prop="FieldRules.Op" />
            <ChoyBooleanField :store="store" prop="FieldRules.Allow" />
          </ChoyOneToManyField>
        </div>

        <div v-if="activeLeaf?.kind === 'method'" class="role-data-rules-field__pane min-h-0 min-w-0 flex-1">
          <ChoyOneToManyField
            :store="store"
            prop="MethodAccesses"
            hide-label
            :max-table-height="tableMaxHeight"
            :default-record="defaultMethodAccess"
            :row-filter="methodRowFilter"
            :detail-to="false"
          >
            <ChoyManyToOneIdField
              :store="store"
              prop="MethodAccesses.MetaServiceId"
              :empty-display="methodEmptyDisplay"
              :readonly="methodPickerReadonly"
              :condition="[methodPickerCondition]"
            />
            <ChoyBooleanField :store="store" prop="MethodAccesses.Allow" />
          </ChoyOneToManyField>
        </div>
      </div>
    </ChoyTreeLayout>
  </div>
</template>

<style scoped>
.role-data-rules-field :deep(.choy-tree__label) {
  display: flex;
  overflow: hidden;
  text-overflow: clip;
}
</style>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { createModelStore } from '@/web/web/stores/registry';
import {
  ChoyBooleanField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySelectionField,
  ChoyTree,
  ChoyTreeLayout,
} from '@/web';
import type { ChoyTreeLoadFn, ChoyTreeNodeProxy } from '@/web/web/components/layout/ChoyTree.vue';
import { createTranslate } from '@/web/web/i18n';
import { condition, type QueryCondition } from '@/core/service/api/query';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import type { TreeNavWidthNode } from '@/web/web/components/layout/choyTreeLayoutWidth';
import {
  buildApplicationNameIndex,
  buildModelApplicationIndex,
  buildRoleDataRulesAppChildren,
  buildRoleDataRulesLazyCatalog,
  buildRoleDataRulesUnassignedChildren,
  buildServiceModelIndex,
  countRoleDataRulesForNode,
  methodAccessServiceIds,
  referencedRuleModelIds,
  unassignedModelCondition,
  defaultRoleDataRuleRecord,
  exclusiveMethodAccessScope,
  matchesRoleDataRuleRow,
  parseRoleDataRulesLeaf,
  type RoleDataRulesCollections,
  type RoleDataRulesLeaf,
  type RoleDataRulesMatchContext,
  type RoleDataRulesNode,
} from './role_data_rules_catalog';

defineOptions({ name: 'RoleDataRulesField' });

const { _t } = createTranslate('auth', { scope: 'web/views/RoleDataRulesField' });

const props = defineProps<{
  store: ModelStore<Role>;
}>();

const store = props.store;
const treeProps = { label: '__label', children: 'children', isLeaf: '__leafKnown' } as const;
const formRoot = inject<{
  draft?: Record<string, any>;
  mode?: string;
} | null>('form-root', null);

/** Scope ids stay on Browse/Save even though the tree already names the leaf. */
const SCOPE_COMPANION_PATHS = [
  'RecordRules.MetaApplicationId',
  'RecordRules.MetaModelId',
  'FieldRules.MetaApplicationId',
  'FieldRules.MetaModelId',
  'MethodAccesses.MetaApplicationId',
  'MethodAccesses.MetaModelId',
] as const;
let registeredScopeStoreId = '';

const catalog = ref<RoleDataRulesNode[]>([]);
const catalogRootKeys = ['catalog'];
const catalogLoading = ref(false);
const serviceModelById = ref<Map<string, string>>(new Map());
const modelApplicationById = ref<Map<string, string>>(new Map());
const applicationNameById = ref<Map<string, string>>(new Map());
const knownApplicationNames = ref<string[]>([]);
const MODEL_LIMIT = 5000;
const selectedKey = ref<string | null>(null);
const selectedNode = ref<RoleDataRulesNode | null>(null);
const mainEl = ref<HTMLElement | null>(null);
const tableMaxHeight = ref(360);
let tableMaxObserver: ResizeObserver | null = null;

const activeLeaf = computed(() => parseRoleDataRulesLeaf(selectedNode.value));
const matchContext = computed(
  (): RoleDataRulesMatchContext => ({
    serviceModelById: serviceModelById.value,
    modelApplicationById: modelApplicationById.value,
    applicationNameById: applicationNameById.value,
  }),
);

/** Live Form collections; mount tests without form-root count as empty. */
const collections = computed((): RoleDataRulesCollections => {
  const draft = formRoot?.draft;
  return {
    record: Array.isArray(draft?.RecordRules) ? draft.RecordRules : [],
    field: Array.isArray(draft?.FieldRules) ? draft.FieldRules : [],
    method: Array.isArray(draft?.MethodAccesses) ? draft.MethodAccesses : [],
  };
});

/** Model leaves narrow Field to that model; Global/Application keep empty as all fields. */
const fieldPickerCondition = computed((): QueryCondition<any> => {
  const leaf = activeLeaf.value;
  if (leaf?.kind === 'field' && leaf.scope === 'model' && leaf.modelId) {
    return condition(['ModelId', '=', leaf.modelId]);
  }
  return condition(['Id', '=', '0']);
});

/** Model leaves list that model's services; Global/Application stay all-methods grants. */
const methodPickerCondition = computed((): QueryCondition<any> => {
  const leaf = activeLeaf.value;
  if (leaf?.kind === 'method' && leaf.scope === 'model' && leaf.modelId) {
    return condition(['ModelId', '=', leaf.modelId]);
  }
  return condition(['Id', '=', '0']);
});

const fieldPickerReadonly = computed(() => {
  const leaf = activeLeaf.value;
  return !leaf || leaf.kind !== 'field' || leaf.scope !== 'model';
});

const methodPickerReadonly = computed(() => {
  const leaf = activeLeaf.value;
  return !leaf || leaf.kind !== 'method' || leaf.scope !== 'model';
});

const fieldEmptyDisplay = computed(() => {
  const leaf = activeLeaf.value;
  if (leaf?.kind === 'field' && leaf.scope !== 'global') return _t('All fields');
  return _t('Global');
});

const methodEmptyDisplay = computed(() => {
  const leaf = activeLeaf.value;
  if (leaf?.kind === 'method' && leaf.scope !== 'global') return _t('All methods');
  return _t('Global');
});

function unregisterScopeCompanions(storeId: string): void {
  for (const path of SCOPE_COMPANION_PATHS) {
    unregisterFieldPath(storeId, path);
  }
}

function syncScopeCompanionRegistration(): void {
  const nextStoreId = String((store as { storeId?: string } | undefined)?.storeId || '').trim();
  if (registeredScopeStoreId && registeredScopeStoreId !== nextStoreId) {
    unregisterScopeCompanions(registeredScopeStoreId);
    registeredScopeStoreId = '';
  }
  if (!nextStoreId) return;
  for (const path of SCOPE_COMPANION_PATHS) {
    registerFieldPath(nextStoreId, path, { companion: true });
  }
  registeredScopeStoreId = nextStoreId;
}
syncScopeCompanionRegistration();
watch(
  () => (store as { storeId?: string } | undefined)?.storeId,
  () => {
    syncScopeCompanionRegistration();
  },
);

function catalogLabels() {
  return {
    catalog: _t('Service Permissions'),
    unassigned: _t('Unassigned'),
    record: _t('Record Rules'),
    field: _t('Field Rules'),
    method: _t('Method Access'),
    recordGlobal: _t('Record Rules (Global)'),
    fieldGlobal: _t('Field Rules (Global)'),
    methodGlobal: _t('Method Access (Global)'),
  };
}

/** Id plus owning model id; nested ModelId avoids expanding every MetaModel scalar. */
const SERVICE_INDEX_FIELDS = ['Id', { ModelId: ['Id'] }];
const MODEL_INDEX_FIELDS = ['Id', 'Application', 'Abstract'];
const pendingServiceIndexIds = new Set<string>();
const pendingModelIndexIds = new Set<string>();

function mergeServiceModelIndex(rows: unknown): void {
  const next = buildServiceModelIndex(Array.isArray(rows) ? (rows as any[]) : []);
  if (!next.size) return;
  const merged = new Map(serviceModelById.value);
  for (const [id, modelId] of next) merged.set(id, modelId);
  serviceModelById.value = merged;
}

function mergeModelApplicationIndex(rows: unknown): void {
  const next = buildModelApplicationIndex(Array.isArray(rows) ? (rows as any[]) : []);
  if (!next.size) return;
  const merged = new Map(modelApplicationById.value);
  for (const [id, application] of next) merged.set(id, application);
  modelApplicationById.value = merged;
}

/** Resolve owning models for method grants already on this Role. */
async function ensureServiceModelIndex(): Promise<void> {
  const missing = methodAccessServiceIds(collections.value.method).filter(
    (id) => !serviceModelById.value.has(id) && !pendingServiceIndexIds.has(id),
  );
  if (!missing.length) return;
  for (const id of missing) pendingServiceIndexIds.add(id);
  try {
    const serviceStore = createModelStore('meta.MetaService');
    const services = await serviceStore.Search(['Id', 'in', missing] as any, {
      fields: SERVICE_INDEX_FIELDS as any,
      limit: missing.length,
    } as any);
    mergeServiceModelIndex(services);
  } catch (e) {
    console.warn('[RoleDataRulesField] service index load failed', e);
  } finally {
    for (const id of missing) pendingServiceIndexIds.delete(id);
  }
}

/** Load Application names for models referenced by this Role's rule rows. */
async function ensureRuleModelIndex(): Promise<void> {
  const missing = referencedRuleModelIds(collections.value, serviceModelById.value).filter(
    (id) => !modelApplicationById.value.has(id) && !pendingModelIndexIds.has(id),
  );
  if (!missing.length) return;
  for (const id of missing) pendingModelIndexIds.add(id);
  try {
    const modelStore = createModelStore('meta.MetaModel');
    const rows = asRows(
      await modelStore.Search(['Id', 'in', missing] as any, {
        fields: MODEL_INDEX_FIELDS as any,
        limit: missing.length,
      } as any),
    );
    mergeModelApplicationIndex(rows);
  } catch (e) {
    console.warn('[RoleDataRulesField] model index load failed', e);
  } finally {
    for (const id of missing) pendingModelIndexIds.delete(id);
  }
}

/** Reverse-lookup service owners, then the models those rules hang under. */
async function ensureRuleLookup(): Promise<void> {
  await ensureServiceModelIndex();
  await ensureRuleModelIndex();
}

function asRows(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

/** A Search that returns the limit may have truncated the catalog. */
function assertCompleteSearch(rows: unknown[], limit: number, label: string): void {
  if (rows.length >= limit) {
    throw new Error(`${label} Search reached limit ${limit}`);
  }
}

async function loadCatalog(): Promise<void> {
  catalogLoading.value = true;
  try {
    const appStore = createModelStore('meta.MetaApplication');
    const modelStore = createModelStore('meta.MetaModel');
    const apps = await appStore.Search([], { fields: ['Id', 'Name'], limit: MODEL_LIMIT } as any);
    const appRows = asRows(apps);
    assertCompleteSearch(appRows, MODEL_LIMIT, 'MetaApplication');
    applicationNameById.value = buildApplicationNameIndex(appRows);
    knownApplicationNames.value = [...applicationNameById.value.values()];
    const unassignedCount = Number(
      await modelStore.Count(unassignedModelCondition(knownApplicationNames.value) as any),
    ) || 0;
    await ensureRuleLookup();
    catalog.value = buildRoleDataRulesLazyCatalog(appRows, unassignedCount > 0, catalogLabels());
  } catch (e) {
    console.warn('[RoleDataRulesField] catalog load failed', e);
    catalog.value = buildRoleDataRulesLazyCatalog([], false, catalogLabels());
    serviceModelById.value = new Map();
    modelApplicationById.value = new Map();
    applicationNameById.value = new Map();
    knownApplicationNames.value = [];
  } finally {
    catalogLoading.value = false;
  }
}

/** Expand an application or Unassigned folder by loading that group's model names. */
const loadTreeChildren: ChoyTreeLoadFn = async (node: ChoyTreeNodeProxy, resolve) => {
  const data = node?.data as RoleDataRulesNode | undefined;
  try {
    const modelStore = createModelStore('meta.MetaModel');
    if (data?.__id?.startsWith('app:')) {
      const applicationId = data.__id.slice('app:'.length);
      const applicationName = String(data.__applicationName || applicationNameById.value.get(applicationId) || '').trim();
      const rows = asRows(
        await modelStore.Search(['Application', '=', applicationName] as any, {
          fields: ['Id', 'Name', 'Application', 'Abstract'],
          limit: MODEL_LIMIT,
        } as any),
      );
      assertCompleteSearch(rows, MODEL_LIMIT, 'MetaModel');
      resolve(buildRoleDataRulesAppChildren(applicationId, rows, catalogLabels()));
      return;
    }
    if (data?.__id === 'unassigned') {
      const rows = asRows(
        await modelStore.Search(unassignedModelCondition(knownApplicationNames.value) as any, {
          fields: ['Id', 'Name', 'Application', 'Abstract'],
          limit: MODEL_LIMIT,
        } as any),
      );
      assertCompleteSearch(rows, MODEL_LIMIT, 'MetaModel');
      resolve(buildRoleDataRulesUnassignedChildren(rows, catalogLabels()));
      return;
    }
    if (data?.__id?.startsWith('model:')) {
      resolve(Array.isArray(data.children) ? data.children : []);
      return;
    }
    resolve([]);
  } catch (e) {
    console.warn('[RoleDataRulesField] tree children load failed', e);
    resolve([]);
  }
};

/** Kind leaves edit rules; catalog / Application / Model groups only fold the tree. */
function isCatalogNodeSelectable(node: unknown): boolean {
  return parseRoleDataRulesLeaf(node) != null;
}

function onSelect(node: RoleDataRulesNode | null): void {
  selectedNode.value = node;
}

/** Rolled-up matching-row count for a catalog node; zero stays unlabeled. */
function ruleCountForNode(node: unknown): number {
  return countRoleDataRulesForNode(node as RoleDataRulesNode, collections.value, matchContext.value);
}

/** Loaded tree labels for nav auto-width; model names can widen the pane after expand. */
function toTreeWidthNodes(nodes: RoleDataRulesNode[] | undefined): TreeNavWidthNode[] {
  return (nodes || []).map((node) => {
    const count = ruleCountForNode(node);
    const children = toTreeWidthNodes(node.children);
    const out: TreeNavWidthNode = { label: String(node.__label || '') };
    if (count > 0) out.count = count;
    if (children.length) out.children = children;
    return out;
  });
}

const treeWidthNodes = computed(() => toTreeWidthNodes(catalog.value));

function makeRowFilter(kind: RoleDataRulesLeaf['kind']) {
  const leaf = activeLeaf.value;
  return (row: Record<string, any>) => {
    if (!leaf || leaf.kind !== kind) return false;
    return matchesRoleDataRuleRow(row, leaf, matchContext.value);
  };
}

/** New function identity when the leaf changes so O2M tableRows recomputes. */
const recordRowFilter = computed(() => makeRowFilter('record'));
const fieldRowFilter = computed(() => makeRowFilter('field'));
const methodRowFilter = computed(() => makeRowFilter('method'));

function defaultRecordRule(): Record<string, any> {
  return defaultRoleDataRuleRecord(activeLeaf.value, { Kind: 'grant', PermRead: true });
}

function defaultFieldRule(): Record<string, any> {
  return defaultRoleDataRuleRecord(activeLeaf.value, { Op: 'read', Allow: true });
}

function defaultMethodAccess(): Record<string, any> {
  return defaultRoleDataRuleRecord(activeLeaf.value, { Allow: true });
}

/** In edit mode, a concrete service grant drops Application / Model ids. */
function normalizeMethodAccessScopes(): void {
  if (formRoot?.mode && formRoot.mode !== 'edit') return;
  for (const row of collections.value.method) {
    exclusiveMethodAccessScope(row);
  }
}

watch(
  () =>
    [
      formRoot?.mode || '',
      collections.value.method
        .map((row) =>
          [row?.MetaServiceId, row?.MetaModelId, row?.MetaApplicationId]
            .map((value) => String(value ?? ''))
            .join('|'),
        )
        .join(';'),
    ].join('#'),
  () => {
    normalizeMethodAccessScopes();
  },
  { immediate: true },
);

watch(
  () =>
    [
      referencedRuleModelIds(collections.value, serviceModelById.value).join('\0'),
      methodAccessServiceIds(collections.value.method).join('\0'),
    ].join('#'),
  () => {
    void ensureRuleLookup();
  },
);

/** Cap the open kind table at the remaining split-pane body. */
function measureTableMaxHeight(): void {
  const el = mainEl.value;
  if (!el) return;
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return;
  const style = getComputedStyle(el as unknown as Element);
  const pad =
    (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
  const next = Math.floor((Number(el.clientHeight) || 0) - pad);
  if (next > 0) tableMaxHeight.value = next;
}

function bindTableMaxObserver(): void {
  tableMaxObserver?.disconnect();
  tableMaxObserver = null;
  const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const el = mainEl.value;
  if (!Observer || !el) return;
  tableMaxObserver = new Observer(() => {
    measureTableMaxHeight();
  });
  tableMaxObserver.observe(el as unknown as Element);
}

onMounted(() => {
  void loadCatalog();
  bindTableMaxObserver();
  void nextTick(() => measureTableMaxHeight());
});

watch(mainEl, (el) => {
  if (!el) return;
  bindTableMaxObserver();
  measureTableMaxHeight();
});

watch(activeLeaf, () => {
  void nextTick(() => measureTableMaxHeight());
});

onBeforeUnmount(() => {
  tableMaxObserver?.disconnect();
  tableMaxObserver = null;
  if (!registeredScopeStoreId) return;
  unregisterScopeCompanions(registeredScopeStoreId);
  registeredScopeStoreId = '';
});
</script>
