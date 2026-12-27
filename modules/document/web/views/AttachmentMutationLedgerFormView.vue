<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, createTo: props.createTo }"
    view-mode="display"
    title-prop="DisplayName"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="attachment-mutation-ledger-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="attachment-mutation-ledger-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Action" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="MutationId" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Status" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="ErrorCode" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="request">
          <ChoyTab :label="_t('Request')" value="request">
            <ChoyJsonField :store="store" prop="RequestJson" />
          </ChoyTab>
          <ChoyTab :label="_t('Response')" value="response">
            <ChoyJsonField :store="store" prop="ResponseJson" />
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="attachment-mutation-ledger-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentMutationLedger from '@/document/service/models/attachment_mutation_ledger';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'AttachmentMutationLedgerFormView', inheritAttrs: true });
const { _t } = createTranslate('document', { scope: 'web/views/AttachmentMutationLedgerFormView' });

const props = defineProps<{
  store?: ModelStore<AttachmentMutationLedger>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const store = resolvePageStore(props.store, 'AttachmentMutationLedgerFormView');
const { recordId, viewMode } = props;
</script>
