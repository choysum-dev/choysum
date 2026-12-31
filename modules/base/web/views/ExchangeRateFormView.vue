<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="DisplayName"
    :action-ids="{ create: exchangeRateActions.create, edit: exchangeRateActions.edit, copy: exchangeRateActions.copy, delete: exchangeRateActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <div data-testid="exchange-rate-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <ChoyVarcharField
                v-if="mode !== 'create'"
                :store="store"
                prop="DisplayName"
                hide-label
                hide-help
                :show-word-limit="false"
                readonly
                data-testid="exchange-rate-form-display-name"
              />
              <div
                v-else
                class="exchange-rate-form-create-title"
                data-testid="exchange-rate-form-create-title"
              >
                {{ exchangeRateDraftTitle(formData) }}
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="CurrencyId"
                :search-view="CurrencyListView"
                :search-view-title="_t('Select Currency')"
              />
            </ChoyCol>
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="CompanyId"
                :search-view="CompanyListView"
                :search-view-title="_t('Select Company')"
              />
            </ChoyCol>
            <ChoyCol :span="4"><ChoyDateField :store="store" prop="Date" /></ChoyCol>
            <ChoyCol :span="4"><ChoyDecimalField :store="store" prop="Rate" :rules="requiredRules" /></ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyTabs default-value="audit">
            <ChoyFormAuditTab :store="store" data-testid="exchange-rate-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type ExchangeRate from '@/base/service/models/exchange_rate';
import CurrencyListView from './CurrencyListView.vue';
import CompanyListView from './CompanyListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyDateField,
  ChoyDecimalField,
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
import { exchangeRateActions } from './exchange_rate_actions';

defineOptions({ name: 'ExchangeRateFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/ExchangeRateFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = withDefaults(
  defineProps<{
    store?: ModelStore<ExchangeRate>;
    recordId?: string;
    viewMode?: ViewMode;
  }>(),
  {}
);
const store = resolvePageStore(props.store, 'ExchangeRateFormView');
const { recordId, viewMode } = props;

function relationText(value: unknown, keys: string[]): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value !== 'object') return '';
  const rec = value as Record<string, unknown>;
  for (const key of keys) {
    const hit = String(rec[key] ?? '').trim();
    if (hit) return hit;
  }
  return '';
}

function dateText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).trim();
}

/** Draft create title: currency · date · company, else the create-page label. */
function exchangeRateDraftTitle(formData: Record<string, unknown> | undefined): string {
  const display = String(formData?.DisplayName ?? '').trim();
  if (display) return display;
  const parts = [
    relationText(formData?.CurrencyId, ['Code', 'Name', 'DisplayName']),
    dateText(formData?.Date),
    relationText(formData?.CompanyId, ['Name', 'DisplayName', 'Code']),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : _t('Create Exchange Rate');
}
</script>

<style scoped>
.exchange-rate-form-create-title {
  font-size: 1.5rem;
  line-height: 1.3;
  font-weight: 600;
}
</style>
