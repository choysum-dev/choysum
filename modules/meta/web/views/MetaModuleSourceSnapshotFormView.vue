<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!--
    Display-only Form for meta.MetaModuleSourceSnapshot.
    view-mode is hard-pinned to display; omitting mutating action-ids hides
    Edit/Create/Copy/Delete. Catalog sync owns the write path.
  -->
  <ChoyFormView
    v-bind="{ store, recordId: props.recordId }"
    view-mode="display"
    title-prop="DisplayName"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="meta-module-source-snapshot-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="meta-module-source-snapshot-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="ModuleName" :label="_t('Module Name')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="SourceType" :label="_t('Source Type')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="SourceRef" :label="_t('Source Ref')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyBooleanField
              :store="store"
              prop="Available"
              :label="_t('Available')"
              widget="switch"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Version" :label="_t('Version')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="SyncRevision" :label="_t('Sync Revision')" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyVarcharField :store="store" prop="LocalPath" :label="_t('Local Path')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyDatetimeField :store="store" prop="LastSyncAt" :label="_t('Last Sync At')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyDatetimeField :store="store" prop="LastBatchSyncAt" :label="_t('Last Batch Sync At')" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyTextField :store="store" prop="LastErrorMessage" :label="_t('Last Error')" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyJsonField :store="store" prop="ManifestJson" :label="_t('Manifest')" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="meta-module-source-snapshot-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoySection,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';

defineOptions({ name: 'MetaModuleSourceSnapshotFormView', inheritAttrs: true });
const { _t } = createTranslate('meta', { scope: 'web/views/MetaModuleSourceSnapshotFormView' });

const props = defineProps<{ store?: ModelStore<any>; recordId?: string; }>();

const store = resolvePageStore(props.store, 'MetaModuleSourceSnapshotFormView');
</script>
