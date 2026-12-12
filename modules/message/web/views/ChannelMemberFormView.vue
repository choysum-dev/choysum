<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: channelMemberActions.create,
      edit: channelMemberActions.edit,
      copy: channelMemberActions.copy,
      delete: channelMemberActions.delete,
    }"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Membership')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyManyToOneIdField
            :store="store"
            prop="ChannelId"
            :rules="requiredRules"
            :readonly="({ record }) => !!record?.Id"
          />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField
            :store="store"
            prop="UserId"
            :rules="requiredRules"
            :readonly="({ record }) => !!record?.Id"
          />
        </ChoyCol>
        <ChoyCol>
          <ChoySelectionField :store="store" prop="Role" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyBooleanField :store="store" prop="Folded" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="CompanyId" readonly />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Read Cursor')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="LastSeenMessageId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="LastInterestAt" mode="datetime" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type ChannelMember from '@/message/service/models/channel_member';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { channelMemberActions } from './channel_member_actions';

defineOptions({ name: 'ChannelMemberFormView', inheritAttrs: true });
const { _t } = createTranslate('message', { scope: 'web/views/ChannelMemberFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{
  store?: ModelStore<ChannelMember>;
  recordId?: string;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'ChannelMemberFormView');
const { recordId, viewMode } = props;
</script>
