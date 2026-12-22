<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: stateActions.create, edit: stateActions.edit, copy: stateActions.copy, delete: stateActions.delete }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="state-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="Name"
              :rules="requiredRules"
              hide-label
              hide-help
              :show-word-limit="false"
              fit-width
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Code" /></ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField :store="store" prop="CountryId" :search-view="CountryListView" :search-view-title="_t('Select Country')" />
          </ChoyCol>
          <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="IsActive" widget="switch" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="state-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type State from '@/base/service/models/state';
import CountryListView from './CountryListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { stateActions } from './state_actions';

defineOptions({ name: 'StateFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/StateFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<State>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'StateFormView');
const { recordId, viewMode } = props;
</script>
