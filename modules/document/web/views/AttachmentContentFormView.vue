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
      <div data-testid="attachment-content-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="attachment-content-form-display-name"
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
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="metadata">
          <ChoyTab :label="_t('Metadata')" value="metadata">
            <ChoyJsonField :store="store" prop="MetadataJson" />
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="attachment-content-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentContent from '@/document/service/models/attachment_content';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyBigintField,
  ChoyCharField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';

defineOptions({ name: 'AttachmentContentFormView', inheritAttrs: true });
const { _t } = createTranslate('document', { scope: 'web/views/AttachmentContentFormView' });

const props = defineProps<{
  store?: ModelStore<AttachmentContent>;
  recordId?: string;
  viewMode?: ViewMode;
  createTo?: string | RouteLocationRaw | false;
}>();

const store = resolvePageStore(props.store, 'AttachmentContentFormView');
const { recordId, viewMode } = props;
</script>
