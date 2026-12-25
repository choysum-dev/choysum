<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="grant-relation-list w-full min-w-0" data-testid="grant-relation-list">
    <ChoyViewScope :view-mode="editable ? 'edit' : 'display'" :kind="'List'">
      <div class="choy-m2m-list w-full min-w-0">
        <ChoyTableHost
          :data="tableRows"
          :row-key="'id'"
          :row-height="rowHeight"
          :header-height="headerHeight"
          :footer-height="editable ? addLineFooterHeight : undefined"
          :table-height="tableHeight"
          :base-index="1"
          :virtualize="'auto'"
          :frameless="true"
          :enable-sorting="false"
          column-fill-mode="embed-auto"
          :enable-column-resize="true"
        >
          <ChoyTableColumn type="index" label="#" :vColumnProps="{ align: 'end' }" />
          <ChoyTableColumn
            v-for="(col, index) in columns"
            :key="col.key"
            :label="col.label"
            :prop="col.key"
            field-type="varchar"
          >
            <template #default="{ row }">
              <span class="inline-flex min-w-0 items-center gap-2">
                <span class="truncate">{{ row?.values?.[col.key] || '' }}</span>
                <span
                  v-if="index === 0 && row?.locked"
                  class="text-xs text-muted-foreground"
                >{{ _t('Global') }}</span>
              </span>
            </template>
          </ChoyTableColumn>
          <ChoyTableColumn
            v-if="editable"
            :label="_t('Actions')"
            :width="44"
            :vColumnProps="{ align: 'center', width: 44 }"
          >
            <template #default="{ row }">
              <ChoyButton
                type="button"
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-destructive"
                :disabled="busy || row?.locked"
                :aria-label="_t('Delete')"
                data-testid="grant-relation-list-remove"
                @click="emit('remove', String(row?.id || ''))"
              >
                <Trash2 class="size-3.5" aria-hidden="true" />
              </ChoyButton>
            </template>
          </ChoyTableColumn>
          <template v-if="editable" #footer>
            <div class="flex h-full items-center px-3">
              <ChoyButton
                type="button"
                size="sm"
                variant="link"
                class="h-auto px-0"
                :disabled="busy"
                data-testid="grant-relation-list-add"
                @click="openPicker"
              >
                {{ _t('Add a line…') }}
              </ChoyButton>
            </div>
          </template>
        </ChoyTableHost>
      </div>
    </ChoyViewScope>

    <ChoyDialog v-model:open="dialogVisible">
      <ChoyDialogContent
        class="choy-relation-picker-dialog flex max-h-[min(85vh,40rem)] w-[min(90vw,56rem)] max-w-[min(90vw,56rem)] flex-col gap-3 overflow-hidden"
      >
        <ChoyDialogHeader class="shrink-0 text-start">
          <ChoyDialogTitle>{{ searchTitle }}</ChoyDialogTitle>
        </ChoyDialogHeader>
        <div class="choy-relation-picker-list min-h-[16rem] flex-1 overflow-hidden">
          <ChoyViewScope view-mode="display" :kind="'List'">
            <component
              :is="searchList"
              v-if="dialogVisible && searchList && relationStore"
              ref="searchViewRef"
              :store="relationStore"
              v-bind="listPickerChrome"
              :forced-condition="pickerCondition"
            />
          </ChoyViewScope>
        </div>
        <ChoyDialogFooter class="mt-1 shrink-0">
          <ChoyButton type="button" variant="outline" @click="dialogVisible = false">{{ _t('Cancel') }}</ChoyButton>
          <ChoyButton type="button" @click="confirmAdd">{{ _t('OK') }}</ChoyButton>
        </ChoyDialogFooter>
      </ChoyDialogContent>
    </ChoyDialog>
  </div>
</template>

<style scoped>
  .choy-relation-picker-list :deep([data-anchor='choy.list.table']) {
    overflow-x: auto;
  }
</style>

<script setup lang="ts">
import { computed, provide, ref } from 'vue';
import { Trash2 } from 'lucide-vue-next';
import {
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoyTableColumn,
  ChoyTableHost,
  ChoyViewScope,
  choyListPickerChromeProps,
} from '@/web';
import { createModelStore } from '@/web/web/stores/registry';
import { createTranslate } from '@/web/web/i18n';
import { RELATION_PICKER_CLOSE_KEY } from '@/web/web/components/field/relationPickerContext';

defineOptions({ name: 'GrantRelationList' });

export type GrantRelationColumn = { key: string; label: string };
export type GrantRelationRow = {
  id: string;
  locked?: boolean;
  values: Record<string, string>;
};

const props = defineProps<{
  rows: GrantRelationRow[];
  columns: GrantRelationColumn[];
  editable: boolean;
  busy?: boolean;
  targetModel: string;
  searchList: unknown;
  searchTitle: string;
  excludeIds?: string[];
}>();

const emit = defineEmits<{
  add: [records: Array<Record<string, unknown>>];
  remove: [id: string];
}>();

const { _t } = createTranslate('auth', { scope: 'web/views/GrantRelationList' });
const dialogVisible = ref(false);
const searchViewRef = ref<{ selectedItems?: unknown } | null>(null);
const listPickerChrome = choyListPickerChromeProps({ selectionMode: 'multiple' });
const rowHeight = 40;
const headerHeight = 40;
const addLineFooterHeight = 36;
const maxTableHeight = 360;
const relationStore = computed(() => {
  try {
    return createModelStore(props.targetModel);
  } catch {
    return undefined;
  }
});

provide(RELATION_PICKER_CLOSE_KEY, () => {
  dialogVisible.value = false;
});

const tableRows = computed(() => props.rows || []);

const tableHeight = computed(() => {
  const rows = tableRows.value.length;
  const footer = props.editable ? addLineFooterHeight : 0;
  const total = headerHeight + rows * rowHeight + footer;
  if (total <= maxTableHeight) return undefined;
  return maxTableHeight;
});

const pickerCondition = computed(() => {
  const ids = (props.excludeIds?.length ? props.excludeIds : (props.rows || []).map((row) => row.id))
    .map((id) => String(id || '').trim())
    .filter(Boolean);
  const active: unknown[] = ['IsActive', '=', true];
  if (!ids.length) return active;
  return { And: [active, ['Id', 'not in', ids]] };
});

function unwrapSelection(picked: unknown): Array<Record<string, unknown>> {
  let raw: any = picked;
  for (let i = 0; i < 4; i++) {
    if (raw && typeof raw === 'object' && 'value' in raw && !Array.isArray(raw)) {
      raw = raw.value;
      continue;
    }
    break;
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (item && typeof item === 'object' && item.kind === 'record' && item.payload) return item.payload;
      if (item && typeof item === 'object' && item.type === 'record' && item.record) return item.record;
      return item;
    })
    .filter((item) => item && typeof item === 'object');
}

function openPicker(): void {
  if (!props.searchList || !relationStore.value) return;
  dialogVisible.value = true;
}

function confirmAdd(): void {
  const selected = unwrapSelection(searchViewRef.value?.selectedItems).slice();
  dialogVisible.value = false;
  if (!selected.length) return;
  emit('add', selected);
}
</script>
