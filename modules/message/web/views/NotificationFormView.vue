<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: notificationActions.create,
      edit: notificationActions.edit,
      copy: notificationActions.copy,
      delete: notificationActions.delete,
    }"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Notification')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="UserId" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="MessageId" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyBooleanField :store="store" prop="IsRead" />
        </ChoyCol>
        <ChoyCol>
          <ChoySelectionField :store="store" prop="Source" readonly />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="AuthorUid" readonly />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="CompanyId" readonly />
        </ChoyCol>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="CreatedAt" mode="datetime" readonly />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Related Record')">
      <ChoyGrid>
        <ChoyCol :span="12">
          <ChoyReferenceField :store="store" prop="ResId" model-prop="Model" :rules="requiredRules" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Preview')">
      <ChoyGrid>
        <ChoyCol :span="12">
          <ChoyVarcharField :store="store" prop="BodyPreview" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Notification from '@/message/service/models/notification';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { notificationActions } from './notification_actions';

defineOptions({ name: 'NotificationFormView', inheritAttrs: true });
const { _t } = createTranslate('message', { scope: 'web/views/NotificationFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Notification>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'NotificationFormView');
const { recordId, viewMode } = props;
</script>
