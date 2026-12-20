<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFieldBase
    :binding="binding"
    hide-label
    :label="_t('Accessible UI Resources')"
    :label-for-control="false"
  >
    <template #edit>
      <UiAccessPane :editable="true" />
    </template>
    <template #display>
      <UiAccessPane :editable="false" />
    </template>
  </ChoyFieldBase>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, ref, watch } from 'vue';
import { CircleHelp, GitBranch, Menu, Settings } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { createModelStore } from '@/web/web/stores/registry';
import { useField } from '@/web/web/composables/useField';
import {
  ChoyCheckbox,
  ChoyFieldBase,
  ChoyModelTree,
  ChoyTreeLayout,
} from '@/web';
import { createTranslate, translateTerm } from '@/web/web/i18n';
import { useI18n } from 'vue-i18n';
import type { TermReference } from '@/core/service/i18n';
import {
  getInspectedUiResourceId,
  getInspectedUiResourceRequires,
  isInspectedUiResourceRow,
  selectInspectedUiResource,
} from './role_ui_requires_explain';
import {
  actionsFromRouteChilds,
  flattenMenuGrantRows,
  normalizeAccessUiResourceIds,
  routesFromMenuChilds,
  toggleAccessUiResourceId,
  type UiGrantRow,
} from './role_ui_access_rows';

defineOptions({ name: 'RoleUiAccessField' });

const { _t } = createTranslate('auth', { scope: 'web/views/RoleUiAccessField' });
const composer = useI18n({ useScope: 'global' });

const props = defineProps<{
  store: ModelStore<Role>;
}>();

const store = props.store;
const binding = useField<Role, 'AccessUiResourceIds'>({
  store,
  prop: 'AccessUiResourceIds',
});

const selectedMenuId = ref<string | null>(null);
/** Stable condition so ChoyModelTree does not reload on every parent render. */
const menuTreeCondition = [['Type', '=', 'MENU']];
const grantRows = ref<UiGrantRow[]>([]);
const grantLoading = ref(false);
const inspected = ref<Record<string, any> | null>(null);
let loadSeq = 0;

const grantedIds = computed(() => new Set(normalizeAccessUiResourceIds(binding.fieldRef().value)));

const inspectedId = computed(() => getInspectedUiResourceId(inspected.value));
const inspectedLabel = computed(() => resolveLabel(inspected.value));
const inspectedRequires = computed(() => getInspectedUiResourceRequires(inspected.value));

function resolveLabel(row?: UiGrantRow | Record<string, any> | null, fallback?: string): string {
  const raw = String(fallback || row?.Title || row?.Name || row?.Id || '');
  return translateTerm(composer, (row?.TitleText as TermReference | null) ?? undefined, raw);
}

function typeIcon(type?: string) {
  switch (type) {
    case 'MENU':
      return Menu;
    case 'ROUTE':
      return GitBranch;
    case 'ACTION':
      return Settings;
    default:
      return CircleHelp;
  }
}

function typeLabel(type?: string): string {
  switch (type) {
    case 'MENU':
      return _t('Menu');
    case 'ROUTE':
      return _t('Route');
    case 'ACTION':
      return _t('Action');
    default:
      return String(type || '');
  }
}

async function loadGrantRows(menuId: string): Promise<void> {
  const seq = ++loadSeq;
  grantLoading.value = true;
  try {
    const uiStore = createModelStore('meta.MetaUiResource');
    const fields = ['Id', 'Name', 'Title', 'TitleText', 'Type', 'Requires', 'Sequence', 'Childs'];
    const menu = (await uiStore.Browse(menuId, fields as any)) as Record<string, any> | null;
    if (seq !== loadSeq) return;
    if (!menu) {
      grantRows.value = [];
      return;
    }
    const routes = routesFromMenuChilds(menu.Childs);
    const routeActions: Array<{ route: unknown; actions: UiGrantRow[] }> = [];
    for (const route of routes) {
      const full = (await uiStore.Browse(route.Id, fields as any)) as Record<string, any> | null;
      if (seq !== loadSeq) return;
      routeActions.push({
        route: full || route,
        actions: actionsFromRouteChilds(full?.Childs),
      });
    }
    grantRows.value = flattenMenuGrantRows(menu, routeActions);
  } catch (e) {
    if (seq !== loadSeq) return;
    console.warn('[RoleUiAccessField] grant rows load failed', e);
    grantRows.value = [];
  } finally {
    if (seq === loadSeq) grantLoading.value = false;
  }
}

function onMenuSelect(node: { __id?: string } | null): void {
  const id = String(node?.__id || '').trim();
  selectedMenuId.value = id || null;
  inspected.value = null;
}

function isGranted(id: string): boolean {
  return grantedIds.value.has(id);
}

function setGranted(id: string, granted: boolean): void {
  if (!binding.env.isEditMode) return;
  binding.fieldRef().value = toggleAccessUiResourceId(binding.fieldRef().value, id, granted) as any;
}

function inspectRow(row: UiGrantRow): void {
  inspected.value = selectInspectedUiResource(row);
}

const UiAccessPane = defineComponent({
  name: 'RoleUiAccessPane',
  props: {
    editable: { type: Boolean, default: false },
  },
  setup(paneProps) {
    return () =>
      h('div', { class: 'role-ui-access-field flex min-h-0 flex-col gap-2', 'data-testid': 'role-ui-access-field' }, [
        h(
          ChoyTreeLayout as any,
          {
            class: 'role-ui-access-field__layout min-h-0 overflow-hidden rounded-md border border-border',
            storageKey: 'auth.Role.ui-access',
          },
          {
            nav: () =>
              h(ChoyModelTree as any, {
                model: 'meta.MetaUiResource',
                parentField: 'ParentId',
                labelField: ['Title', 'Name', 'Id'],
                orderField: 'Sequence',
                fields: ['Type', 'Title', 'TitleText', 'Name', 'Requires', 'Sequence'],
                condition: menuTreeCondition,
                lazy: false,
                defaultExpandAll: false,
                ariaLabel: _t('Menus'),
                selectedKey: selectedMenuId.value,
                'onUpdate:selectedKey': (key: string | null) => {
                  selectedMenuId.value = key;
                },
                onSelect: onMenuSelect,
              }),
            default: () =>
              h('div', { class: 'flex h-full min-h-0 flex-col overflow-auto p-2' }, [
                !selectedMenuId.value
                  ? h(
                      'p',
                      {
                        class: 'text-sm leading-relaxed text-foreground/70',
                        'data-testid': 'role-ui-access-pick-menu',
                      },
                      _t('Select a menu to grant that menu and its routes and actions.'),
                    )
                  : grantLoading.value
                    ? h('p', { class: 'text-sm text-foreground/70' }, _t('Loading…'))
                    : h(
                        'ul',
                        {
                          class: 'm-0 list-none space-y-1 p-0',
                          'data-testid': 'role-ui-access-grant-list',
                        },
                        grantRows.value.map((row) =>
                          h(
                            'li',
                            {
                              key: row.Id,
                              class: [
                                'flex items-center gap-2 rounded-md px-2 py-1.5',
                                isInspectedUiResourceRow(inspectedId.value, row) ? 'bg-muted/60' : '',
                              ],
                            },
                            [
                              h(ChoyCheckbox as any, {
                                'modelValue': isGranted(row.Id),
                                disabled: !paneProps.editable,
                                'aria-label': resolveLabel(row),
                                'onUpdate:modelValue': (value: boolean | 'indeterminate') => {
                                  setGranted(row.Id, value === true);
                                },
                              }),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  class:
                                    'inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-start text-sm',
                                  onClick: () => inspectRow(row),
                                },
                                [
                                  h(typeIcon(row.Type) as any, {
                                    class: 'size-3.5 shrink-0 text-foreground/60',
                                    'aria-hidden': 'true',
                                  }),
                                  h(
                                    'span',
                                    { class: 'shrink-0 text-xs uppercase text-foreground/50' },
                                    typeLabel(row.Type),
                                  ),
                                  h('span', { class: 'truncate' }, resolveLabel(row)),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                inspected.value
                  ? h(
                      'div',
                      {
                        class: 'mt-3 rounded-md border border-border bg-background px-3 py-2.5',
                        'data-testid': 'role-ui-access-requires',
                      },
                      [
                        h('div', { class: 'mb-1.5 text-[13px] font-semibold' }, [
                          _t('Requires → derived Method RPCs'),
                          h('span', { class: 'ms-2 font-medium text-foreground' }, inspectedLabel.value),
                        ]),
                        h(
                          'p',
                          { class: 'mb-2 text-sm leading-relaxed text-foreground/70' },
                          _t(
                            'When this resource is granted, these service calls are allowed unless a Method Access deny blocks them. Record and field rules are not derived from the UI tree.',
                          ),
                        ),
                        inspectedRequires.value.length
                          ? h(
                              'ul',
                              { class: 'm-0 list-disc ps-[18px] text-[13px] leading-relaxed' },
                              inspectedRequires.value.map((req) =>
                                h('li', { key: req }, [h('code', req)]),
                              ),
                            )
                          : h(
                              'p',
                              { class: 'm-0 text-[13px] text-foreground/70' },
                              _t('No Requires on this resource — granting it does not derive Method access.'),
                            ),
                      ],
                    )
                  : null,
              ]),
          },
        ),
      ]);
  },
});

watch(selectedMenuId, (id) => {
  if (!id) {
    grantRows.value = [];
    return;
  }
  void loadGrantRows(id);
});
</script>
