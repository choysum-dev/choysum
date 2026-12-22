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
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="channel-form-identity">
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
            <ChoyVarcharField :store="store" prop="DisplayName" readonly />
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
          <ChoyCol>
            <ChoyIntField :store="store" prop="MemberCount" readonly />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="chat">
          <ChoyTab :label="_t('Chat')" value="chat">
            <ChoyGrid>
              <ChoyCol>
                <ChoyVarcharField :store="store" prop="ChatPairKey" readonly />
              </ChoyCol>
              <ChoyCol :span="12">
                <ChoyTextField :store="store" prop="Description" />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="channel-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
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
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { getActionAclChecker } from '@/web/web/actionAcl/checker';
import { channelActions } from './channel_actions';
import { canChannelFormAction } from './channelFormActionGuards';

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
  const rows = store.state?.result?.rows ?? [];
  return canChannelFormAction(actionId, rows, recordId.value, getActionAclChecker(), channelActions.copy);
}
</script>
