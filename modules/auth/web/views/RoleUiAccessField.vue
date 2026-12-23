<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="role-ui-access-field flex h-full min-h-0 flex-col" data-testid="role-ui-access-field">
    <ChoyTreeLayout
      class="role-ui-access-field__layout h-full min-h-0 overflow-hidden rounded-md border border-border"
      storage-key="auth.Role.ui-access"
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
          :empty-text="_t('No UI permissions')"
          :aria-label="_t('UI permission catalog')"
          :is-selectable="isCatalogNodeSelectable"
          :default-expanded-keys="catalogRootKeys"
          expand-on-click-node
          lazy
          :load="loadTreeChildren"
          v-model:selected-key="selectedKey"
          @select="onSelect"
        >
          <template #default="{ data }">
            <span class="role-ui-access-field__node flex w-full min-w-0 items-center gap-1.5">
              <component
                :is="iconForNode(data)"
                v-if="iconForNode(data)"
                class="size-3.5 shrink-0 text-foreground/60"
                aria-hidden="true"
              />
              <span class="min-w-0 flex-1 truncate">{{ nodeLabel(data) }}</span>
              <span
                v-if="grantCountForNode(data)"
                class="ml-auto inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-muted px-1 text-[10px] tabular-nums text-muted-foreground"
                data-testid="role-ui-access-count"
                data-tree-nav-trailing
              >{{ grantCountForNode(data) }}</span>
            </span>
          </template>
        </ChoyTree>
      </template>

      <div
        ref="mainEl"
        class="role-ui-access-field__main flex h-full min-h-0 flex-col overflow-hidden p-2"
      >
        <p
          v-if="!activeLeaf"
          class="mb-2 text-sm leading-relaxed text-foreground/70"
          data-testid="role-ui-access-pick-leaf"
        >
          {{ _t('Select Global, an application, or a menu to edit its switches, routes, and actions.') }}
        </p>

        <p
          v-else-if="paneLoading"
          class="mb-2 text-sm leading-relaxed text-foreground/70"
          data-testid="role-ui-access-pane-loading"
        >
          {{ _t('Loading…') }}
        </p>

        <div
          v-else
          class="role-ui-access-field__pane flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto"
          data-testid="role-ui-access-pane"
        >
          <ChoySection
            v-for="section in paneSections"
            :key="section.key"
            :title="section.title"
            class="role-ui-access-field__section gap-2"
          >
            <ChoyGrid gap="sm">
              <ChoyCol
                v-for="item in section.items"
                :key="item.key"
                :span="paneColSpan(section)"
                :label-gutter="false"
              >
                <div
                  class="flex min-w-0 flex-col gap-0.5 rounded-md px-1 py-0.5"
                  :class="inspectedKey === item.key ? 'bg-muted/50' : ''"
                  :data-testid="'role-ui-access-row-' + item.key"
                  @click="inspectPaneItem(item)"
                >
                  <RoleUiAccessSwitch
                    :model-value="item.on"
                    :label="item.label"
                    :name="'ui-access-' + item.key"
                    :readonly="!canEdit"
                    @update:model-value="(on) => setPaneItem(item, on)"
                    @click.stop
                  />
                  <p
                    v-if="item.meta"
                    class="m-0 text-[12px] leading-snug text-foreground/60"
                    data-testid="role-ui-access-row-meta"
                  >
                    {{ item.meta }}
                  </p>
                  <p
                    v-if="item.denied"
                    class="m-0 text-[12px] leading-snug text-foreground/70"
                    data-testid="role-ui-access-denied"
                  >
                    {{ _t('Denied on the UI Resources ledger. Turn the switch on to allow this scope.') }}
                  </p>
                  <p
                    v-else-if="item.wildcard"
                    class="m-0 text-[12px] leading-snug text-foreground/70"
                    data-testid="role-ui-access-wildcard"
                  >
                    {{
                      item.wildcard === 'global'
                        ? _t('Covered by Global Allow. Turning this switch off does not revoke that broader grant.')
                        : _t('Covered by application Allow. Turning this switch off does not revoke that broader grant.')
                    }}
                  </p>
                </div>
              </ChoyCol>
            </ChoyGrid>
          </ChoySection>
        </div>
      </div>
    </ChoyTreeLayout>
  </div>
</template>

<style scoped>
.role-ui-access-field :deep(.choy-tree__label) {
  display: flex;
  overflow: hidden;
  text-overflow: clip;
}

.role-ui-access-field__pane :deep([data-anchor='choy.section'] + [data-anchor='choy.section']) {
  margin-top: 0.75rem;
}

.role-ui-access-field__section :deep([data-slot='choy-section-content']),
.role-ui-access-field__section :deep([data-slot='field-set']) {
  gap: 0.5rem;
}
</style>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { GitBranch, Menu } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyCol, ChoyGrid, ChoySection, ChoyTree, ChoyTreeLayout } from '@/web';
import type { ChoyTreeLoadFn, ChoyTreeNodeProxy } from '@/web/web/components/layout/ChoyTree.vue';
import { useField } from '@/web/web/composables/useField';
import { createTranslate, translateTerm } from '@/web/web/i18n';
import { useI18n } from 'vue-i18n';
import type { TermReference } from '@/core/service/i18n';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import type { TreeNavWidthNode } from '@/web/web/components/layout/choyTreeLayoutWidth';
import RoleUiAccessSwitch from './RoleUiAccessSwitch.vue';
import {
  applicationProductLabel,
  applyRoleUiAccessSwitch,
  buildRoleUiAccessLazyCatalog,
  buildRoleUiAccessMenuChildren,
  buildRoleUiAccessUngroupedChildren,
  defaultRoleUiAccessRecord,
  findRoleUiAccessRow,
  buildRoleUiAccessIndex,
  countRoleUiAccessGrantForNode,
  mergeRoleUiAccessJoins,
  mergeRoleUiAccessResources,
  actionsForRoutes,
  pagesForMenu,
  ungroupedRoutes,
  isRoleUiAccessDenied,
  isRoleUiAccessSwitchOn,
  normalizeRoleUiAccessPath,
  parseRoleUiAccessLeaf,
  refId,
  roleUiAccessWildcardCover,
  settingsAppNameFromMenu,
  type RoleUiAccessApplication,
  type RoleUiAccessGrantTarget,
  type RoleUiAccessIndex,
  type RoleUiAccessModule,
  type RoleUiAccessNode,
  type RoleUiAccessResource,
} from './role_ui_access_catalog';

defineOptions({ name: 'RoleUiAccessField' });

const { _t } = createTranslate('auth', { scope: 'web/views/RoleUiAccessField' });
const composer = useI18n({ useScope: 'global' });

const props = defineProps<{
  store: ModelStore<Role>;
}>();

const store = props.store;
const treeProps = { label: '__label', children: 'children', isLeaf: '__leafKnown' } as const;
const formRoot = inject<{
  draft?: Record<string, any>;
  mode?: string;
} | null>('form-root', null);

const uiResourcesField = useField({ store, prop: 'UiResources' });
const uiResourcesArray = uiResourcesField.asMutableArray<Record<string, any>>();

/** Scope ids stay on Browse/Save even though the tree already names the leaf. */
const SCOPE_COMPANION_PATHS = [
  'UiResources.Allow',
  'UiResources.MetaApplicationId',
  'UiResources.MetaUiResourceId',
] as const;
let registeredScopeStoreId = '';

const catalog = ref<RoleUiAccessNode[]>([]);
const catalogIndex = ref<RoleUiAccessIndex>(
  buildRoleUiAccessIndex([], [], []),
);
const catalogRootKeys = ['catalog'];
const catalogLoading = ref(false);
const selectedKey = ref<string | null>(null);
const selectedNode = ref<RoleUiAccessNode | null>(null);
const inspectedKey = ref<string | null>(null);
const applicationLabels = ref<Record<string, string>>({});
const paneLoading = ref(false);
const titledResourceIds = new Set<string>();
const lookedUpGrantIds = new Set<string>();
let paneSeq = 0;
let grantLookupSeq = 0;
const mainEl = ref<HTMLElement | null>(null);

const activeLeaf = computed(() => parseRoleUiAccessLeaf(selectedNode.value));

const canEdit = computed(() => {
  const mode = String(formRoot?.mode || '').trim();
  if (!mode) return true;
  return mode === 'edit' || mode === 'create';
});

/** Live Form UiResources; mount tests without form-root count as empty. */
const uiResourceRows = computed((): Array<Record<string, any>> => {
  const fromField = uiResourcesArray.getItems();
  if (Array.isArray(fromField)) return fromField;
  const draft = formRoot?.draft;
  return Array.isArray(draft?.UiResources) ? draft.UiResources : [];
});

type PaneItem = {
  key: string;
  label: string;
  meta: string;
  target: RoleUiAccessGrantTarget;
  resourceId?: string;
  on: boolean;
  denied: boolean;
  wildcard: 'global' | 'application' | null;
};

type PaneSection = {
  key: string;
  title: string;
  items: PaneItem[];
};

function resourceRow(id: string): RoleUiAccessResource | undefined {
  return catalogIndex.value.resourcesById.get(id);
}

function titleTextOf(raw: Record<string, any> | undefined): TermReference | undefined {
  const titleText = raw?.TitleText;
  if (!titleText || typeof titleText !== 'object') return undefined;
  return titleText as TermReference;
}

function resourceTitle(id: string, fallback = ''): string {
  const raw = resourceRow(id) as Record<string, any> | undefined;
  if (raw) return displayResourceTitle(raw, fallback || id);
  return fallback || id;
}

/** Translated TitleText, then Title / TitleText.src, then a product fallback. */
function displayResourceTitle(raw: Record<string, any>, fallback = ''): string {
  const titleText = titleTextOf(raw);
  const src = String(titleText?.src || '').trim();
  const title = String(raw.Title || '').trim();
  const name = String(raw.Name || raw.Id || '').trim();
  const fb = title || src || fallback || name;
  const appName = settingsAppNameFromMenu(raw.Name);
  if (appName && applicationLabels.value[appName]) return applicationLabels.value[appName];
  const translated = translateTerm(composer, titleText, fb);
  if (translated && translated !== name) return translated;
  return translated || fb;
}

function paneItemMeta(resourceId: string | undefined): string {
  if (!resourceId) return '';
  const raw = resourceRow(resourceId);
  if (!raw) return '';
  const type = String(raw.Type || '')
    .trim()
    .toUpperCase();
  const typeLabel =
    type === 'MENU' ? _t('Menu') : type === 'ROUTE' ? _t('Route') : type === 'ACTION' ? _t('Action') : '';
  const path = normalizeRoleUiAccessPath(raw.UiPath);
  const name = String(raw.Name || '').trim();
  // Menus keep Name so folder and leaf rows stay comparable; routes keep the path.
  const detail = type === 'MENU' ? name || path : path || name;
  if (typeLabel && detail) return `${typeLabel} · ${detail}`;
  return typeLabel || detail;
}

function paneItemForTarget(
  key: string,
  label: string,
  target: RoleUiAccessGrantTarget,
  resourceId?: string,
): PaneItem {
  const rows = uiResourceRows.value;
  const resource = resourceId ? resourceRow(resourceId) : undefined;
  return {
    key,
    label,
    meta: paneItemMeta(resourceId),
    target,
    resourceId,
    on: isRoleUiAccessSwitchOn(rows, target),
    denied: isRoleUiAccessDenied(rows, target),
    wildcard: resourceId
      ? roleUiAccessWildcardCover(rows, {
          resourceId,
          applicationId: refId(resource?.MetaApplicationId),
        })
      : null,
  };
}

const paneSections = computed((): PaneSection[] => {
  const leaf = activeLeaf.value;
  if (!leaf) return [];
  if (leaf.scope === 'global') {
    return [
      {
        key: 'global',
        title: _t('Global'),
        items: [paneItemForTarget('global', _t('Allow all UI resources'), { scope: 'global' })],
      },
    ];
  }
  if (leaf.scope === 'application') {
    return [
      {
        key: 'application',
        title: _t('Application'),
        items: [
          paneItemForTarget(
            `app:${leaf.applicationId}`,
            _t('Allow all UI resources in this application'),
            { scope: 'application', applicationId: leaf.applicationId },
          ),
        ],
      },
    ];
  }

  const node = selectedNode.value;
  const sections: PaneSection[] = [];
  if (leaf.scope === 'menu') {
    sections.push({
      key: 'menu',
      title: _t('This menu'),
      items: [
        paneItemForTarget(
          `resource:${leaf.resourceId}`,
          resourceTitle(leaf.resourceId, nodeLabel(node)),
          { scope: 'resource', resourceId: leaf.resourceId },
          leaf.resourceId,
        ),
      ],
    });
  } else {
    sections.push({
      key: 'page',
      title: _t('This route'),
      items: [
        paneItemForTarget(
          `resource:${leaf.resourceId}`,
          resourceTitle(leaf.resourceId, nodeLabel(node)),
          { scope: 'resource', resourceId: leaf.resourceId },
          leaf.resourceId,
        ),
      ],
    });
  }

  const routeIds = node?.paneRouteIds || [];
  if (leaf.scope === 'menu' && routeIds.length) {
    sections.push({
      key: 'pages',
      title: _t('Routes'),
      items: routeIds.map((routeId) =>
        paneItemForTarget(
          `resource:${routeId}`,
          resourceTitle(routeId),
          { scope: 'resource', resourceId: routeId },
          routeId,
        ),
      ),
    });
  }

  const actionIds = node?.paneActionIds || [];
  if (actionIds.length) {
    sections.push({
      key: 'actions',
      title: _t('Actions'),
      items: actionIds.map((actionId) =>
        paneItemForTarget(
          `resource:${actionId}`,
          resourceTitle(actionId),
          { scope: 'resource', resourceId: actionId },
          actionId,
        ),
      ),
    });
  }
  return sections;
});

/** One switch stays full width; lists fill 2 then 3 columns as the pane widens. */
function paneColSpan(section: PaneSection): number | { base: number; md: number; lg: number } {
  return section.items.length > 1 ? { base: 12, md: 6, lg: 4 } : 12;
}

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
    catalog: _t('UI Permissions'),
    global: _t('Global'),
    ungroupedRoutes: _t('Ungrouped routes'),
  };
}

/** Tree labels and ParentId forest; Requires stays off the catalog Search. */
const RESOURCE_FIELDS = [
  'Id',
  'Name',
  'Title',
  'TitleText',
  'Type',
  { ParentId: ['Id'] },
  { MetaApplicationId: ['Id'] },
  'ParentPath',
  'Sequence',
  'UiPath',
] as const;

/** Grant reverse lookup: type and menu ancestry, without titles. */
const GRANT_LOOKUP_FIELDS = [
  'Id',
  'Type',
  { ParentId: ['Id'] },
  { MetaApplicationId: ['Id'] },
  'ParentPath',
  'UiPath',
] as const;

/** Child MENU flags for expandability; titles load on expand. */
const CHILD_MENU_FLAG_FIELDS = ['Id', 'Type', { ParentId: ['Id'] }] as const;

/** Ungrouped folder listing; titles can load with the leftover routes. */
const UNGROUPED_ROUTE_FIELDS = [
  'Id',
  'Name',
  'Title',
  'TitleText',
  'Type',
  'Sequence',
  'UiPath',
] as const;

const APP_LIMIT = 5000;
const RESOURCE_LIMIT = 10000;
const JOIN_LIMIT = 20000;

/** Join tables only need endpoint ids; shorthand ManyToOne would expand related scalars. */
const MENU_ROUTE_FIELDS = [
  { MenuUiResourceId: ['Id'] },
  { RouteUiResourceId: ['Id'] },
] as const;
const ROUTE_ACTION_FIELDS = [
  { RouteUiResourceId: ['Id'] },
  { ActionUiResourceId: ['Id'] },
] as const;

function asRows(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

/** A Search that returns the limit may have truncated the catalog. */
function assertCompleteSearch(rows: unknown[], limit: number, label: string): void {
  if (rows.length >= limit) {
    throw new Error(`${label} Search reached limit ${limit}`);
  }
}

function rememberTitledResources(rows: RoleUiAccessResource[]): void {
  for (const row of rows) {
    const id = refId(row?.Id);
    if (id) titledResourceIds.add(id);
  }
}

function paneTitleIds(node: RoleUiAccessNode | null): string[] {
  const leaf = parseRoleUiAccessLeaf(node);
  if (!leaf || (leaf.scope !== 'menu' && leaf.scope !== 'ungrouped-route')) return [];
  return [leaf.resourceId, ...(node?.paneRouteIds || []), ...(node?.paneActionIds || [])].filter(
    (id, index, all) => !!id && all.indexOf(id) === index,
  );
}

async function searchResources(condition: unknown, fields: readonly unknown[], limit: number): Promise<any[]> {
  const uiStore = createModelStore('meta.MetaUiResource');
  const rows = asRows(await uiStore.Search(condition as any, { fields: [...fields], limit } as any));
  assertCompleteSearch(rows, limit, 'MetaUiResource');
  return rows;
}

function grantedResourceIds(): string[] {
  const ids: string[] = [];
  for (const row of uiResourceRows.value) {
    const id = refId(row?.MetaUiResourceId);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function applyPaneToNode(node: RoleUiAccessNode | null): void {
  const leaf = parseRoleUiAccessLeaf(node);
  if (!node || !leaf) return;
  if (leaf.scope === 'menu') {
    const paneRouteIds = pagesForMenu(catalogIndex.value, leaf.resourceId);
    node.paneRouteIds = paneRouteIds;
    node.paneActionIds = actionsForRoutes(catalogIndex.value, paneRouteIds);
    return;
  }
  if (leaf.scope === 'ungrouped-route') {
    node.paneRouteIds = [leaf.resourceId];
    node.paneActionIds = actionsForRoutes(catalogIndex.value, [leaf.resourceId]);
  }
}

async function searchMenuRoutes(condition: unknown): Promise<any[]> {
  const menuRouteStore = createModelStore('meta.MetaUiResourceMenuRoute');
  const rows = asRows(
    await menuRouteStore.Search(condition as any, {
      fields: [...MENU_ROUTE_FIELDS],
      limit: JOIN_LIMIT,
    } as any),
  );
  assertCompleteSearch(rows, JOIN_LIMIT, 'MetaUiResourceMenuRoute');
  return rows;
}

async function searchRouteActions(condition: unknown): Promise<any[]> {
  const routeActionStore = createModelStore('meta.MetaUiResourceRouteAction');
  const rows = asRows(
    await routeActionStore.Search(condition as any, {
      fields: [...ROUTE_ACTION_FIELDS],
      limit: JOIN_LIMIT,
    } as any),
  );
  assertCompleteSearch(rows, JOIN_LIMIT, 'MetaUiResourceRouteAction');
  return rows;
}

async function ensureGrantLookup(): Promise<void> {
  const missing = grantedResourceIds().filter((id) => !lookedUpGrantIds.has(id));
  if (!missing.length) return;
  const seq = ++grantLookupSeq;
  try {
  const grantedRows = await searchResources(['Id', 'in', missing], GRANT_LOOKUP_FIELDS, RESOURCE_LIMIT);
  if (seq !== grantLookupSeq) return;
  catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, grantedRows);

  const actionIds = grantedRows
    .filter((row) => String(row?.Type || '').trim().toUpperCase() === 'ACTION')
    .map((row) => refId(row?.Id))
    .filter(Boolean);
  let routeActionRows: any[] = [];
  if (actionIds.length) {
    routeActionRows = await searchRouteActions(['ActionUiResourceId', 'in', actionIds]);
    if (seq !== grantLookupSeq) return;
    catalogIndex.value = mergeRoleUiAccessJoins(catalogIndex.value, [], routeActionRows);
  }

  const routeIds = [
    ...grantedRows
      .filter((row) => String(row?.Type || '').trim().toUpperCase() === 'ROUTE')
      .map((row) => refId(row?.Id)),
    ...routeActionRows.map((row) => refId(row?.RouteUiResourceId)),
  ].filter((id, index, all) => !!id && all.indexOf(id) === index);

  const missingRouteIds = routeIds.filter((id) => !catalogIndex.value.resourcesById.has(id));
  if (missingRouteIds.length) {
    const routeRows = await searchResources(['Id', 'in', missingRouteIds], GRANT_LOOKUP_FIELDS, RESOURCE_LIMIT);
    if (seq !== grantLookupSeq) return;
    catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, routeRows);
  }

  let menuRouteRows: any[] = [];
  if (routeIds.length) {
    menuRouteRows = await searchMenuRoutes(['RouteUiResourceId', 'in', routeIds]);
    if (seq !== grantLookupSeq) return;
    catalogIndex.value = mergeRoleUiAccessJoins(catalogIndex.value, menuRouteRows, []);
  }

  const menuIds = [
    ...grantedRows
      .filter((row) => String(row?.Type || '').trim().toUpperCase() === 'MENU')
      .map((row) => refId(row?.Id)),
    ...menuRouteRows.map((row) => refId(row?.MenuUiResourceId)),
  ].filter((id, index, all) => !!id && all.indexOf(id) === index);
  const missingMenuIds = menuIds.filter((id) => {
    const row = catalogIndex.value.resourcesById.get(id);
    return !row || !String(row.ParentPath || '').trim();
  });
  if (missingMenuIds.length) {
    const menuRows = await searchResources(['Id', 'in', missingMenuIds], GRANT_LOOKUP_FIELDS, RESOURCE_LIMIT);
    if (seq !== grantLookupSeq) return;
    catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, menuRows);
  }

  for (const id of missing) lookedUpGrantIds.add(id);
  } catch (e) {
    if (seq !== grantLookupSeq) return;
    console.warn('[RoleUiAccessField] grant lookup failed', e);
  }
}

async function loadCatalog(): Promise<void> {
  catalogLoading.value = true;
  titledResourceIds.clear();
  lookedUpGrantIds.clear();
  try {
    const appStore = createModelStore('meta.MetaApplication');
    const moduleStore = createModelStore('meta.MetaModule');
    const [apps, modules, rootMenus] = await Promise.all([
      appStore.Search([], { fields: ['Id', 'Name'], limit: APP_LIMIT } as any),
      moduleStore.Search([], { fields: ['Name', 'Category'], limit: APP_LIMIT } as any),
      searchResources(
        { And: [['Type', '=', 'MENU'], ['ParentId', 'is', null]] },
        RESOURCE_FIELDS,
        RESOURCE_LIMIT,
      ),
    ]);
    const appRows = asRows(apps) as RoleUiAccessApplication[];
    const moduleRows = asRows(modules) as RoleUiAccessModule[];
    const rootRows = asRows(rootMenus) as RoleUiAccessResource[];
    assertCompleteSearch(appRows, APP_LIMIT, 'MetaApplication');
    assertCompleteSearch(moduleRows, APP_LIMIT, 'MetaModule');
    rememberTitledResources(rootRows);
    const rootIds = rootRows.map((row) => refId(row?.Id)).filter(Boolean);
    const childFlags = rootIds.length
      ? await searchResources(
          { And: [['Type', '=', 'MENU'], ['ParentId', 'in', rootIds]] },
          CHILD_MENU_FLAG_FIELDS,
          RESOURCE_LIMIT,
        )
      : [];
    let index = mergeRoleUiAccessResources(buildRoleUiAccessIndex(rootRows, [], []), childFlags);
    const labelsByApp: Record<string, string> = {};
    const titledRows = [...index.resourcesById.values()];
    for (const app of appRows) {
      const name = String(app?.Name ?? '').trim();
      if (!name) continue;
      const fallback = applicationProductLabel(name, moduleRows, titledRows);
      const root = titledRows.find(
        (row) =>
          String(row?.Name ?? '').trim() === `${name}.menu.root` &&
          String(row?.Type ?? '')
            .trim()
            .toUpperCase() === 'MENU',
      ) as Record<string, any> | undefined;
      labelsByApp[name] = (root ? displayResourceTitle(root, fallback) : fallback) || name;
    }
    applicationLabels.value = labelsByApp;
    catalogIndex.value = index;
    catalog.value = buildRoleUiAccessLazyCatalog(appRows, index, catalogLabels());
    await ensureGrantLookup();
  } catch (e) {
    console.warn('[RoleUiAccessField] catalog load failed', e);
    applicationLabels.value = {};
    catalogIndex.value = buildRoleUiAccessIndex([], [], []);
    catalog.value = buildRoleUiAccessLazyCatalog([], catalogIndex.value, catalogLabels());
  } finally {
    catalogLoading.value = false;
  }
}

/** Load child menus or ungrouped route titles the first time a folder expands. */
const loadTreeChildren: ChoyTreeLoadFn = async (node: ChoyTreeNodeProxy, resolve) => {
  const data = node?.data as RoleUiAccessNode | undefined;
  try {
    if (data?.__id === 'ungrouped-routes') {
      const routeRows = await searchResources(
        { And: [['Type', '=', 'ROUTE']] },
        UNGROUPED_ROUTE_FIELDS,
        RESOURCE_LIMIT,
      );
      rememberTitledResources(routeRows);
      catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, routeRows);
      const routeIds = routeRows.map((row) => refId(row?.Id)).filter(Boolean);
      if (routeIds.length) {
        const menuRouteRows = await searchMenuRoutes(['RouteUiResourceId', 'in', routeIds]);
        catalogIndex.value = mergeRoleUiAccessJoins(catalogIndex.value, menuRouteRows, []);
      }
      resolve(buildRoleUiAccessUngroupedChildren(catalogIndex.value));
      return;
    }
    const leaf = parseRoleUiAccessLeaf(data);
    if (leaf?.scope === 'menu') {
      const rows = await searchResources(
        { And: [['Type', '=', 'MENU'], ['ParentId', '=', leaf.resourceId]] },
        RESOURCE_FIELDS,
        RESOURCE_LIMIT,
      );
      rememberTitledResources(rows);
      catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, rows);
      const childIds = rows.map((row) => refId(row?.Id)).filter(Boolean);
      if (childIds.length) {
        const grandchildFlags = await searchResources(
          { And: [['Type', '=', 'MENU'], ['ParentId', 'in', childIds]] },
          CHILD_MENU_FLAG_FIELDS,
          RESOURCE_LIMIT,
        );
        catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, grandchildFlags);
      }
      resolve(buildRoleUiAccessMenuChildren(catalogIndex.value, leaf.resourceId));
      return;
    }
    resolve([]);
  } catch (e) {
    console.warn('[RoleUiAccessField] tree children load failed', e);
    resolve([]);
  }
};

async function loadPaneResources(node: RoleUiAccessNode | null): Promise<void> {
  const leaf = parseRoleUiAccessLeaf(node);
  if (!leaf || (leaf.scope !== 'menu' && leaf.scope !== 'ungrouped-route')) return;
  if (leaf.scope === 'menu') {
    const menuRouteRows = await searchMenuRoutes(['MenuUiResourceId', '=', leaf.resourceId]);
    catalogIndex.value = mergeRoleUiAccessJoins(catalogIndex.value, menuRouteRows, []);
    const routeIds = menuRouteRows.map((row) => refId(row?.RouteUiResourceId)).filter(Boolean);
    if (routeIds.length) {
      const routeRows = await searchResources(['Id', 'in', routeIds], RESOURCE_FIELDS, RESOURCE_LIMIT);
      rememberTitledResources(routeRows);
      catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, routeRows);
      const routeActionRows = await searchRouteActions(['RouteUiResourceId', 'in', routeIds]);
      catalogIndex.value = mergeRoleUiAccessJoins(catalogIndex.value, [], routeActionRows);
      const actionIds = routeActionRows.map((row) => refId(row?.ActionUiResourceId)).filter(Boolean);
      const missingActions = actionIds.filter((id) => !titledResourceIds.has(id));
      if (missingActions.length) {
        const actionRows = await searchResources(['Id', 'in', missingActions], RESOURCE_FIELDS, RESOURCE_LIMIT);
        rememberTitledResources(actionRows);
        catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, actionRows);
      }
    }
  } else {
    if (!catalogIndex.value.resourcesById.has(leaf.resourceId) || !titledResourceIds.has(leaf.resourceId)) {
      const routeRows = await searchResources(['Id', 'in', [leaf.resourceId]], RESOURCE_FIELDS, RESOURCE_LIMIT);
      rememberTitledResources(routeRows);
      catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, routeRows);
    }
    const routeActionRows = await searchRouteActions(['RouteUiResourceId', '=', leaf.resourceId]);
    catalogIndex.value = mergeRoleUiAccessJoins(catalogIndex.value, [], routeActionRows);
    const actionIds = routeActionRows.map((row) => refId(row?.ActionUiResourceId)).filter(Boolean);
    const missingActions = actionIds.filter((id) => !titledResourceIds.has(id));
    if (missingActions.length) {
      const actionRows = await searchResources(['Id', 'in', missingActions], RESOURCE_FIELDS, RESOURCE_LIMIT);
      rememberTitledResources(actionRows);
      catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, actionRows);
    }
  }
  applyPaneToNode(node);
}

/** Fetch pane joins and titles for the selected menu/route. */
async function ensurePaneTitles(node: RoleUiAccessNode | null): Promise<void> {
  const seq = ++paneSeq;
  paneLoading.value = true;
  try {
    await loadPaneResources(node);
    if (seq !== paneSeq) return;
    const ids = paneTitleIds(node).filter((id) => !titledResourceIds.has(id));
    if (ids.length) {
      const rows = await searchResources(['Id', 'in', ids], RESOURCE_FIELDS, RESOURCE_LIMIT);
      if (seq !== paneSeq) return;
      rememberTitledResources(rows);
      catalogIndex.value = mergeRoleUiAccessResources(catalogIndex.value, rows);
      applyPaneToNode(node);
    }
  } catch (e) {
    if (seq !== paneSeq) return;
    console.warn('[RoleUiAccessField] pane title load failed', e);
  } finally {
    if (seq === paneSeq) paneLoading.value = false;
  }
}

/** Global / application / menu / ungrouped-route leaves edit grants; folders only fold. */
function isCatalogNodeSelectable(node: unknown): boolean {
  return parseRoleUiAccessLeaf(node) != null;
}

function onSelect(node: RoleUiAccessNode | null): void {
  selectedNode.value = node;
  const leaf = parseRoleUiAccessLeaf(node);
  inspectedKey.value = null;
  if (leaf?.scope === 'menu' || leaf?.scope === 'ungrouped-route') {
    inspectedKey.value = `resource:${leaf.resourceId}`;
    void ensurePaneTitles(node);
    return;
  }
  paneSeq += 1;
  paneLoading.value = false;
}

function inspectPaneItem(item: PaneItem): void {
  inspectedKey.value = item.key;
}

function setPaneItem(item: PaneItem, on: boolean): void {
  if (!canEdit.value) return;
  const items = uiResourcesArray.getItems();
  const existing = findRoleUiAccessRow(items, item.target);
  const index = existing ? items.indexOf(existing) : -1;
  if (on) {
    if (index >= 0) {
      const next = applyRoleUiAccessSwitch(items, item.target, true);
      uiResourcesField.fieldRef().value = next as any;
      return;
    }
    uiResourcesArray.insertItem(defaultRoleUiAccessRecord(item.target));
    return;
  }
  if (index >= 0) uiResourcesArray.removeItemAt(index);
}

function grantCountForNode(node: unknown): number {
  return countRoleUiAccessGrantForNode(node as RoleUiAccessNode, uiResourceRows.value, catalogIndex.value);
}

function nodeLabel(node: RoleUiAccessNode | null | undefined): string {
  if (!node) return '';
  const leaf = parseRoleUiAccessLeaf(node);
  if (leaf?.scope === 'menu' || leaf?.scope === 'ungrouped-route') {
    const raw = resourceRow(leaf.resourceId) as Record<string, any> | undefined;
    if (raw) return displayResourceTitle(raw, String(node.__label || ''));
  }
  const raw = node.resource;
  if (raw) return displayResourceTitle(raw, String(node.__label || ''));
  return String(node.__label || '');
}

function iconForNode(node: RoleUiAccessNode | null | undefined) {
  switch (node?.__icon) {
    case 'menu':
      return Menu;
    case 'route':
      return GitBranch;
    default:
      return null;
  }
}

/** Loaded tree labels for nav auto-width; lazy titles can widen the pane after expand. */
function toTreeWidthNodes(nodes: RoleUiAccessNode[] | undefined): TreeNavWidthNode[] {
  return (nodes || []).map((node) => {
    const count = grantCountForNode(node);
    const children = toTreeWidthNodes(node.children);
    const out: TreeNavWidthNode = { label: nodeLabel(node) };
    if (count > 0) out.count = count;
    if (children.length) out.children = children;
    return out;
  });
}

const treeWidthNodes = computed(() => toTreeWidthNodes(catalog.value));

watch(
  uiResourceRows,
  () => {
    void ensureGrantLookup();
  },
  { deep: true },
);

onMounted(() => {
  void loadCatalog();
});

onBeforeUnmount(() => {
  if (!registeredScopeStoreId) return;
  unregisterScopeCompanions(registeredScopeStoreId);
  registeredScopeStoreId = '';
});
</script>
