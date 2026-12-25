<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: messageActions.create,
      edit: messageActions.edit,
      copy: messageActions.copy,
      delete: messageActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="message-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="message-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Type" :rules="requiredRules" />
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
          <ChoyCol :span="12">
            <ChoyTextField :store="store" prop="Body" :rules="requiredRules" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="related">
          <ChoyTab :label="_t('Related Record')" value="related">
            <ChoyGrid>
              <ChoyCol :span="12">
                <ChoyReferenceField :store="store" prop="ResId" model-prop="Model" :rules="requiredRules" />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="message-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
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
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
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
