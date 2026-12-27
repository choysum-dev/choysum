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
      <div data-testid="attachment-upload-session-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="attachment-upload-session-form-display-name"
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
            <ChoySelectionField :store="store" prop="Operation" />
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
            <ChoyManyToOneIdField :store="store" prop="IssuerUserId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="BusinessRequestId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="ProposedFileName" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="ProposedContentType" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBigintField :store="store" prop="ProposedSizeBytes" />
          </ChoyCol>
          <ChoyCol>
            <ChoyCharField :store="store" prop="ChecksumSha256" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBigintField :store="store" prop="UploadedSizeBytes" />
          </ChoyCol>
          <ChoyCol>
            <ChoyCharField :store="store" prop="UploadedChecksumSha256" />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField :store="store" prop="UploadedContentType" />
          </ChoyCol>
          <ChoyCol>
            <ChoyBigintField :store="store" prop="MaxUploadBytes" />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="RequiredChecksumAlgorithm" />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField :store="store" prop="ExpiresAt" mode="datetime" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneField :store="store" prop="AttachmentContentId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="payload">
          <ChoyTab :label="_t('Payload')" value="payload">
            <ChoyGrid>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="UploadedPayloadRef" />
              </ChoyCol>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="AllowedMimeTypes" />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="attachment-upload-session-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentUploadSession from '@/document/service/models/attachment_upload_session';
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

defineOptions({ name: 'AttachmentUploadSessionFormView', inheritAttrs: true });
const { _t } = createTranslate('document', { scope: 'web/views/AttachmentUploadSessionFormView' });

const props = defineProps<{
  store?: ModelStore<AttachmentUploadSession>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const store = resolvePageStore(props.store, 'AttachmentUploadSessionFormView');
const { recordId, viewMode } = props;
</script>
