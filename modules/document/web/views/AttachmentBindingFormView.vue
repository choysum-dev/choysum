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
      <div data-testid="attachment-binding-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="attachment-binding-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Status" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="OwnerModel" />
          </ChoyCol>
          <ChoyCol>
            <ChoyReferenceField :store="store" prop="OwnerRecordId" model-prop="OwnerModel" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="FieldName" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneField :store="store" prop="AttachmentContentId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="DisplayFileName" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="DownloadDisposition" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="UnboundAt" mode="datetime" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="attachment-binding-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentBinding from '@/document/service/models/attachment_binding';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'AttachmentBindingFormView', inheritAttrs: true });

const props = defineProps<{
  store?: ModelStore<AttachmentBinding>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const store = resolvePageStore(props.store, 'AttachmentBindingFormView');
const { recordId, viewMode } = props;
</script>
