<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="UserSearchView"
    :action-ids="{ create: userActions.create, delete: userActions.delete }"
  >
    <!-- Domain bulk workflow → after Delete in the selection toolbar. -->
    <template #selection-actions="{ selectedItems }">
      <ChoyAction
        v-if="canActivateUser && selectedInactiveIds(selectedItems).length"
        data-testid="user-list-activate"
        :action-id="userActivateAction"
        :can-action="canAction"
        :busy="bulkBusy"
        :aria-busy="bulkBusy || undefined"
        @execute="() => void onActivateSelected(selectedItems)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-if="canDeactivateUser && selectedActiveIds(selectedItems).length"
        data-testid="user-list-deactivate"
        :action-id="userDeactivateAction"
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

    <ChoyImageField
      v-if="isUserAvatarFieldVisible(collaborationCaps)"
      prop="Avatar"
      :store="store"
      empty-glyph="user"
      data-testid="user-list-avatar"
    />
    <ChoyVarcharField prop="Username" :store="store" />
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
    <ChoyVarcharField prop="Email" :store="store" />
    <ChoyVarcharField prop="Phone" :store="store" />
    <ChoyVarcharField prop="FullName" :store="store" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoyBooleanField :store="store" prop="IsActive" data-testid="user-list-active" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type User from '@/auth/service/models/user/user';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyImageField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoyTableColumn,
  ChoyVarcharField,
  useListWorkflowAction,
} from '@/web';
import UserSearchView from './UserSearchView.vue';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { isUserAvatarFieldVisible } from './user_avatar_visibility';
import { userActions, userActivateAction, userDeactivateAction } from './user_actions';
import { selectedActiveIds as selectedIdsForActive } from './active_state_helpers';

defineOptions({ name: 'UserListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/UserListView' });
const collaborationCaps = useReactiveCollaborationCaps();

const props = defineProps<{ store?: ModelStore<User> }>();

const store = resolvePageStore(props.store, 'UserListView');
const { canAction } = usePermission();
const canActivateUser = computed(() => canAction(userActivateAction));
const canDeactivateUser = computed(() => canAction(userDeactivateAction));

const { listRef, expose } = useListViewExpose<User>();
defineExpose(expose);

const { busy: bulkBusy, run: runBulkWorkflow } = useListWorkflowAction({
  listRef: listRef as any,
  reload: 'apply',
  clearSelection: true,
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update user state')),
});

function selectedActiveIds(selectedItems: unknown): string[] {
  return selectedIdsForActive(selectedItems, true);
}

function selectedInactiveIds(selectedItems: unknown): string[] {
  return selectedIdsForActive(selectedItems, false);
}

function deactivateConfirm(selectedItems: unknown) {
  const count = selectedActiveIds(selectedItems).length;
  return {
    title: count === 1 ? _t('Deactivate user') : _t('Deactivate users'),
    message:
      count === 1
        ? _t('The user stays on file but cannot sign in.')
        : _t('Selected users stay on file but cannot sign in.'),
    confirmText: _t('Deactivate'),
    cancelText: _t('Cancel'),
    destructive: true,
  };
}

async function runUserStateChange(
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
  });
}

async function onActivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runUserStateChange('Activate', selectedInactiveIds(selectedItems));
}

async function onDeactivateSelected(selectedItems: unknown): Promise<void> {
  if (bulkBusy.value) return;
  await runUserStateChange('Deactivate', selectedActiveIds(selectedItems));
}
</script>
