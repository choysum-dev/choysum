<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: channelActions.create,
      edit: channelActions.edit,
      copy: channelActions.copy,
      delete: channelActions.delete,
    }"
    :can-action="canChannelAction"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Channel')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Name" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoySelectionField
            :store="store"
            prop="ChannelType"
            :rules="requiredRules"
            :readonly="({ record }) => !!record?.Id"
          />
        </ChoyCol>
        <ChoyCol>
          <ChoyBooleanField :store="store" prop="Active" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="CompanyId" readonly />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Chat')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="ChatPairKey" readonly />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="Description" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Channel from '@/message/service/models/channel';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTextField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { getActionAclChecker } from '@/web/web/actionAcl/checker';
import { channelActions } from './channel_actions';

defineOptions({ name: 'ChannelFormView', inheritAttrs: true });
const { _t } = createTranslate('message', { scope: 'web/views/ChannelFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Channel>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'ChannelFormView');
const route = useRoute();
const viewMode = props.viewMode;
const recordId = computed(() => {
  const fromProps = String(props.recordId ?? '').trim();
  if (fromProps) return fromProps;
  const param = route.params?.id ?? route.params?.Id;
  return String(Array.isArray(param) ? param[0] : param ?? '').trim();
});

function canChannelAction(actionId: string | undefined): boolean {
  const checker = getActionAclChecker();
  if (typeof checker !== 'function') return false;
  if (actionId && !checker(actionId)) return false;
  if (actionId && actionId === channelActions.copy) {
    const currentId = recordId.value;
    const rows = store.state?.result?.rows ?? [];
    const row = rows.find(
      item => item && typeof item === 'object' && 'Id' in item && String((item as { Id?: unknown }).Id ?? '') === currentId
    ) as { ChatPairKey?: unknown } | undefined;
    if (row && String(row.ChatPairKey ?? '').trim()) return false;
  }
  return true;
}
</script>
