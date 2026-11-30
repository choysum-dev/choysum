<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode, showHeader, createTo }"
    :action-ids="{ create: stateActions.create, edit: stateActions.edit, copy: stateActions.copy, delete: stateActions.delete }"
    v-on="$attrs"
  >
    <ChoyCard :title="_t('State/Province Information')" class="mb-3.5"><ChoyGrid :cols="12">
        <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Name" :rules="requiredRules" /></ChoyCol>
        <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Code" /></ChoyCol>
        <ChoyCol :span="4"><ChoyManyToOneField :store="store" prop="CountryId" :search-view="CountryListView" :search-view-title="_t('Select Country')"
        /></ChoyCol>
      </ChoyGrid>
      <ChoyGrid :cols="12">
        <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="IsActive" /></ChoyCol>
      </ChoyGrid>
    </ChoyCard>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { RouteLocationRaw } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type State from '@/base/service/models/state';
import CountryListView from './CountryListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyBooleanField, ChoyCard, ChoyCol, ChoyFormView, ChoyGrid, ChoyManyToOneField, ChoyVarcharField} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { stateActions } from './state_actions';

defineOptions({ name: 'StateFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/StateFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = withDefaults(
  defineProps<{ store?: ModelStore<State>; recordId?: string; viewMode?: ViewMode; showHeader?: boolean; createTo?: string | RouteLocationRaw | false }>(),
  { showHeader: true, createTo: undefined }
);
const store = resolvePageStore(props.store, 'StateFormView');
const { recordId, viewMode, showHeader, createTo } = props;
</script>

