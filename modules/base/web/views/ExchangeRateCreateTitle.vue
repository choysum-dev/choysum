<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    class="exchange-rate-form-create-title"
    data-testid="exchange-rate-form-create-title"
  >
    {{ title }}
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import { createModelStore } from '@/web/web/stores/registry';
import { toDateOnlyString } from '@/core/service/utils/normalization';

defineOptions({ name: 'ExchangeRateCreateTitle' });
const { _t } = createTranslate('base', { scope: 'web/views/ExchangeRateFormView' });
const props = defineProps<{ formData?: Record<string, unknown> }>();
const relationLabels = reactive<Record<string, string>>({});
const pendingRelationLabels = new Set<string>();

function relationId(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (value && typeof value === 'object') return String((value as { Id?: unknown }).Id ?? '').trim();
  return '';
}

function relationCacheKey(modelName: string, id: string): string {
  return `${modelName}:${id}`;
}

function relationText(modelName: string, value: unknown, keys: string[]): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') {
    const id = String(value).trim();
    return id ? String(relationLabels[relationCacheKey(modelName, id)] || '').trim() : '';
  }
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
  if (typeof value === 'string') {
    const raw = value.trim();
    return raw.length >= 10 ? raw.slice(0, 10) : raw;
  }
  return toDateOnlyString(value);
}

async function hydrateRelationLabel(modelName: string, value: unknown, keys: string[]): Promise<void> {
  if (value && typeof value === 'object') return;
  const id = relationId(value);
  const cacheKey = relationCacheKey(modelName, id);
  if (!id || relationLabels[cacheKey] || pendingRelationLabels.has(cacheKey)) return;
  pendingRelationLabels.add(cacheKey);
  try {
    const relStore = createModelStore(modelName);
    const row = await relStore.Browse(id, ['Id', ...keys] as any);
    const label = relationText(modelName, row, keys);
    if (label) relationLabels[cacheKey] = label;
  } catch {
    // Keep the create title free of raw ids when Browse is unavailable.
  } finally {
    pendingRelationLabels.delete(cacheKey);
  }
}

watch(
  () => [props.formData?.CurrencyId, props.formData?.CompanyId] as const,
  ([currencyId, companyId]) => {
    void hydrateRelationLabel('base.Currency', currencyId, ['Code', 'Name', 'DisplayName']);
    void hydrateRelationLabel('base.Company', companyId, ['Name', 'DisplayName', 'Code']);
  },
  { immediate: true },
);

/** Draft create title: currency · date · company once a currency is chosen. */
const title = computed(() => {
  const formData = props.formData;
  const display = String(formData?.DisplayName ?? '').trim();
  if (display) return display;
  const currency = relationText('base.Currency', formData?.CurrencyId, ['Code', 'Name', 'DisplayName']);
  const currencySelected = !!(currency || relationId(formData?.CurrencyId));
  if (!currencySelected) return _t('Create Exchange Rate');
  const parts = [
    currency,
    dateText(formData?.Date),
    relationText('base.Company', formData?.CompanyId, ['Name', 'DisplayName', 'Code']),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : _t('Create Exchange Rate');
});
</script>

<style scoped>
.exchange-rate-form-create-title {
  font-size: 1.5rem;
  line-height: 1.3;
  font-weight: 600;
}
</style>
