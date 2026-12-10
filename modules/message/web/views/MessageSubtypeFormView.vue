<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    :action-ids="{
      create: messageSubtypeActions.create,
      edit: messageSubtypeActions.edit,
      copy: messageSubtypeActions.copy,
      delete: messageSubtypeActions.delete,
    }"
    :can-action="canSubtypeFormAction"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Subtype')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyVarcharField
            :store="store"
            prop="InternalName"
            :rules="requiredRules"
            :readonly="isDiscussionsSeed"
            :help="isDiscussionsSeed ? discussionsInternalNameHelp : undefined"
          />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Name" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="Description" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type MessageSubtype from '@/message/service/models/message_subtype';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoyTextField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { messageSubtypeActions } from './message_subtype_actions';

/** Seed InternalName for comments fan-out; keep as literal so web does not import the service model module. */
const DISCUSSIONS_INTERNAL_NAME = 'discussions';

defineOptions({ name: 'MessageSubtypeFormView', inheritAttrs: true });
const { _t } = createTranslate('message', { scope: 'web/views/MessageSubtypeFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const discussionsInternalNameHelp = computed(() =>
  _t('Platform seed subtype; Internal Name cannot be changed.'),
);

const props = defineProps<{ store?: ModelStore<MessageSubtype>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'MessageSubtypeFormView');
const { recordId, viewMode } = props;
const route = useRoute();
const { canAction } = usePermission();

const loadedInternalName = ref('');

async function refreshInternalName() {
  const id = String(props.recordId || route.params.id || '').trim();
  if (!id || id === 'new') {
    loadedInternalName.value = '';
    return;
  }
  try {
    const row = (await store.Browse(id, ['Id', 'InternalName'])) as Partial<MessageSubtype> | null;
    loadedInternalName.value = String(row?.InternalName || '').trim();
  } catch {
    loadedInternalName.value = '';
  }
}

watch(
  () => [props.recordId, route.params.id] as const,
  () => {
    void refreshInternalName();
  },
  { immediate: true },
);

const isDiscussionsSeed = computed(
  () => loadedInternalName.value === DISCUSSIONS_INTERNAL_NAME,
);

function canSubtypeFormAction(actionId: string | undefined): boolean {
  if (!canAction(actionId)) return false;
  if (actionId === messageSubtypeActions.delete && isDiscussionsSeed.value) return false;
  return true;
}
</script>
