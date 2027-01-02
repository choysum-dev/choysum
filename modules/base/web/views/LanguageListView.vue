<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="CatalogActiveSearchView"
    :action-ids="{ create: languageActions.create, delete: languageActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivate && selectedInactiveIds(selectedItems).length"
        data-testid="language-list-activate"
        :action-id="languageActivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        @execute="() => void onActivateSelected(selectedItems)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-if="canDeactivate && selectedActiveIds(selectedItems).length"
        data-testid="language-list-deactivate"
        :action-id="languageDeactivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        :confirm="deactivateConfirm(selectedItems)"
        @execute="() => void onDeactivateSelected(selectedItems)"
      >
        <CircleOff class="size-4" aria-hidden="true" />
        {{ _t('Deactivate') }}
      </ChoyAction>
    </template>
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyVarcharField :store="store" prop="Code" />
    <ChoySelectionField :store="store" prop="Direction" />
    <ChoyVarcharField :store="store" prop="DateFormat" />
    <ChoyBooleanField :store="store" prop="IsActive" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Language from '@/base/service/models/language';
import { languageActions, languageActivateAction, languageDeactivateAction } from './language_actions';
import CatalogActiveSearchView from './CatalogActiveSearchView.vue';
import { selectedCatalogIdsForActive } from './catalogFormHelpers';
import { reloadActiveLanguagesAfterLanguageSave } from './languageFormHelpers';
import { usePermission } from '@/auth/web/composables/usePermission';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyListView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  useListWorkflowAction,
} from '@/web';

defineOptions({ name: 'LanguageListView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/LanguageListView' });
const props = defineProps<{ store?: ModelStore<Language> }>();
const store = resolvePageStore(props.store, 'LanguageListView');
const { canAction } = usePermission();
const canActivate = computed(() => canAction(languageActivateAction));
const canDeactivate = computed(() => canAction(languageDeactivateAction));
const { listRef, expose } = useListViewExpose<Language>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update language state')),
});

function selectedActiveIds(selectedItems: unknown): string[] {
  return selectedCatalogIdsForActive(selectedItems, true);
}

function selectedInactiveIds(selectedItems: unknown): string[] {
  return selectedCatalogIdsForActive(selectedItems, false);
}

function deactivateConfirm(selectedItems: unknown) {
  const count = selectedActiveIds(selectedItems).length;
  return {
    title: count === 1 ? _t('Deactivate language') : _t('Deactivate languages'),
    message:
      count === 1
        ? _t('The language stays on file but is unpublished from Preferences and the guest switcher.')
        : _t('Selected languages stay on file but are unpublished from Preferences and the guest switcher.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runLanguageStateChange(
  method: 'Activate' | 'Deactivate',
  ids: string[],
): Promise<void> {
  if (!ids.length) return;
  const rpc = (store as any)?.[method];
  if (typeof rpc !== 'function') {
    try {
      ChoyMessage.error(method === 'Activate' ? _t('Activate failed') : _t('Deactivate failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runBulkWorkflow(async () => {
    await rpc.call(store, { Ids: ids });
    await reloadActiveLanguagesAfterLanguageSave();
  });
}

async function onActivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runLanguageStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runLanguageStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
