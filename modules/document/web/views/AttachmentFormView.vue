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
      <div data-testid="attachment-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="attachment-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneField :store="store" prop="StoredContentId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBigintField :store="store" prop="SizeBytes" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="MimeType" />
          </ChoyCol>
          <ChoyCol>
            <ChoyCharField :store="store" prop="ChecksumSha256" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="ImageWidth" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="ImageHeight" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="ImageFormat" />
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
            <ChoyVarcharField :store="store" prop="DisplayFileName" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="DownloadDisposition" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="UnboundAt" mode="datetime" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="BindMutationId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="UnbindMutationId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="metadata">
          <ChoyTab :label="_t('Metadata')" value="metadata">
            <ChoyJsonField :store="store" prop="MetadataJson" />
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="attachment-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Attachment from '@/document/service/models/attachment';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyBigintField,
  ChoyCharField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'AttachmentFormView', inheritAttrs: true });
const { _t } = createTranslate('document', { scope: 'web/views/AttachmentFormView' });

const props = defineProps<{
  store?: ModelStore<Attachment>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const store = resolvePageStore(props.store, 'AttachmentFormView');
const { recordId, viewMode } = props;
</script>
