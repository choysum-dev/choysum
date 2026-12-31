<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{ create: addressActions.create, edit: addressActions.edit, copy: addressActions.copy, delete: addressActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <div data-testid="address-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <ChoyVarcharField
                v-if="mode === 'create'"
                :store="store"
                prop="Label"
                hide-label
                hide-help
                :show-word-limit="false"
                :placeholder="_t('Label')"
              />
              <ChoyVarcharField
                v-else
                :store="store"
                prop="DisplayName"
                hide-label
                hide-help
                :show-word-limit="false"
                fit-width
                readonly
              />
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol v-if="mode !== 'create'" :span="4"><ChoyVarcharField :store="store" prop="Label" /></ChoyCol>
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="CountryId"
                :search-view="CountryListView"
                :search-view-title="_t('Select Country')"
              />
            </ChoyCol>
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="StateId"
                :search-view="StateListView"
                :search-view-title="_t('Select State/Province')"
              />
            </ChoyCol>
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="CityId"
                :search-view="CityListView"
                :search-view-title="_t('Select City')"
              />
            </ChoyCol>
            <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="Street1" /></ChoyCol>
            <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="Street2" /></ChoyCol>
            <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Zip" /></ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyTabs default-value="audit">
            <ChoyFormAuditTab :store="store" data-testid="address-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Address from '@/base/service/models/address';
import CountryListView from './CountryListView.vue';
import StateListView from './StateListView.vue';
import CityListView from './CityListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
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
import { addressActions } from './address_actions';

defineOptions({ name: 'AddressFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/AddressFormView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<Address>;
    recordId?: string;
    viewMode?: ViewMode;
  }>(),
  {}
);

const store = resolvePageStore(props.store, 'AddressFormView');
const { recordId, viewMode } = props;
</script>
