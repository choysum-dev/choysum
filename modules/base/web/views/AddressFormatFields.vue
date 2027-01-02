<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <template v-if="!watchOnly">
    <template v-for="(row, rowIndex) in rows" :key="rowIndex">
    <ChoyCol v-for="prop in row" :key="prop" :span="fieldSpan(row, prop, rowCols(rowIndex))">
      <ChoyManyToOneField
        v-if="prop === 'CountryId'"
        :store="store"
        prop="CountryId"
        :hide-label="hideLabel"
        :placeholder="hideLabel ? _t('Country') : undefined"
        :search-view="CountryListView"
        :search-view-title="_t('Select Country')"
      />
      <ChoyManyToOneField
        v-else-if="prop === 'StateId'"
        :store="store"
        prop="StateId"
        :hide-label="hideLabel"
        :placeholder="hideLabel ? _t('State/Province') : undefined"
        :search-view="StateListView"
        :search-view-title="_t('Select State/Province')"
        :condition="statePickerCondition(formData)"
      />
      <ChoyManyToOneField
        v-else-if="prop === 'CityId'"
        :store="store"
        prop="CityId"
        :hide-label="hideLabel"
        :placeholder="hideLabel ? _t('City') : undefined"
        :search-view="CityListView"
        :search-view-title="_t('Select City')"
        :condition="cityPickerCondition(formData)"
      />
      <ChoyVarcharField
        v-else-if="prop === 'Zip'"
        :store="store"
        prop="Zip"
        :hide-label="hideLabel"
        :show-word-limit="false"
        :placeholder="hideLabel ? _t('ZIP') : undefined"
      />
      <ChoyVarcharField
        v-else-if="prop === 'Street1'"
        :store="store"
        prop="Street1"
        :hide-label="hideLabel"
        :show-word-limit="false"
        :placeholder="hideLabel ? _t('Street') : undefined"
      />
      <ChoyVarcharField
        v-else
        :store="store"
        prop="Street2"
        :hide-label="hideLabel"
        :show-word-limit="false"
        :placeholder="hideLabel ? _t('Street 2') : undefined"
      />
    </ChoyCol>
    </template>
  </template>
</template>

<script setup lang="ts">
import { watch } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Address from '@/base/service/models/address';
import CountryListView from './CountryListView.vue';
import StateListView from './StateListView.vue';
import CityListView from './CityListView.vue';
import { cityPickerCondition, relationId, statePickerCondition } from './addressPicker';
import { fieldSpan, type AddressFieldProp } from './addressFormat';
import { ChoyCol, ChoyManyToOneField, ChoyVarcharField } from '@/web';

defineOptions({ name: 'AddressFormatFields', inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    store: ModelStore<Address>;
    formData?: Record<string, unknown>;
    rows: AddressFieldProp[][];
    hideLabel?: boolean;
    watchOnly?: boolean;
    /** Tracks already used on the first format row, e.g. a Label column. */
    firstRowLead?: number;
  }>(),
  { hideLabel: false, watchOnly: false, firstRowLead: 0 },
);

const { _t } = createTranslate('base', { scope: 'web/views/AddressFormatFields' });

const emit = defineEmits<{
  (e: 'country-id', countryId: string): void;
}>();

/** Remaining tracks for a format row after an optional first-row lead. */
function rowCols(rowIndex: number): number {
  if (rowIndex !== 0) return 12;
  const lead = Math.max(0, Math.floor(Number(props.firstRowLead) || 0));
  return Math.max(1, 12 - lead);
}

watch(
  () => relationId(props.formData?.CountryId),
  countryId => emit('country-id', countryId),
  { immediate: true },
);
</script>
