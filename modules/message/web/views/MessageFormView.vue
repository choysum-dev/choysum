<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    :action-ids="{
      create: messageActions.create,
      edit: messageActions.edit,
      copy: messageActions.copy,
      delete: messageActions.delete,
    }"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Message')">
      <ChoyGrid>
        <ChoyCol>
          <ChoySelectionField :store="store" prop="Type" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="AuthorUid" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="CompanyId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyDatetimeField :store="store" prop="CreatedAt" mode="datetime" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Related Record')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Model" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyReferenceField :store="store" prop="ResId" model-prop="Model" :rules="requiredRules" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Body')">
      <ChoyGrid>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="Body" :rules="requiredRules" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Message from '@/message/service/models/message';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyTextField,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { messageActions } from './message_actions';

defineOptions({ name: 'MessageFormView', inheritAttrs: true });
const { _t } = createTranslate('message', { scope: 'web/views/MessageFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Message>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'MessageFormView');
const { recordId, viewMode } = props;
</script>
