<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{
      create: messageSubtypeActions.create,
      edit: messageSubtypeActions.edit,
      copy: messageSubtypeActions.copy,
      delete: messageSubtypeActions.delete,
    }"
    :can-action="canSubtypeFormAction"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="message-subtype-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="Name"
              :rules="requiredRules"
              hide-label
              hide-help
              :show-word-limit="false"
              fit-width
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyVarcharField
              :store="store"
              prop="InternalName"
              :rules="requiredRules"
              :readonly="lockDiscussionsSeed"
              :help="lockDiscussionsSeed ? discussionsInternalNameHelp : undefined"
            />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyTextField :store="store" prop="Description" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="message-subtype-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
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
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoyTabs,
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

/** Existing-record browse of InternalName: pending until known (fail closed for seed locks). */
const seedLookup = ref<'pending' | 'ready'>('pending');
const loadedInternalName = ref('');
let browseSeq = 0;

const existingRecordId = computed(() => {
  const id = String(props.recordId || route.params.id || '').trim();
  if (!id || id === 'new') return '';
  return id;
});

async function refreshInternalName() {
  const id = existingRecordId.value;
  const seq = ++browseSeq;
  if (!id) {
    // Create / copy drafts: unlock InternalName so a copied discussions row can get a new key.
    seedLookup.value = 'ready';
    loadedInternalName.value = '';
    return;
  }
  seedLookup.value = 'pending';
  loadedInternalName.value = '';
  try {
    const row = (await store.Browse(id, ['Id', 'InternalName'])) as Partial<MessageSubtype> | null;
    if (seq !== browseSeq) return;
    loadedInternalName.value = String(row?.InternalName || '').trim();
    seedLookup.value = 'ready';
  } catch {
    if (seq !== browseSeq) return;
    // Fail closed: keep pending so Delete / InternalName stay locked until classification succeeds.
    seedLookup.value = 'pending';
    loadedInternalName.value = '';
  }
}

watch(
  () => [props.recordId, route.params.id, props.viewMode] as const,
  () => {
    void refreshInternalName();
  },
  { immediate: true },
);

/** Lock InternalName + Delete while lookup is pending, or when the row is the discussions seed. */
const lockDiscussionsSeed = computed(() => {
  if (!existingRecordId.value) return false;
  if (seedLookup.value !== 'ready') return true;
  return loadedInternalName.value === DISCUSSIONS_INTERNAL_NAME;
});

function canSubtypeFormAction(actionId: string | undefined): boolean {
  if (!canAction(actionId)) return false;
  if (actionId === messageSubtypeActions.delete && lockDiscussionsSeed.value) return false;
  return true;
}
</script>
