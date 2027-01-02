<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="companyStore">
    <CompanyFormView
      v-if="ready"
      :initial-values="initialValues"
    />
  </ChoyPage>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import CompanyFormView from '../views/CompanyFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { useAuthStore } from '@/auth/web/stores/auth';
import type Company from '@/base/service/models/company';
import { ChoyPage } from '@/web';

defineOptions({ name: 'CompanyPage' });

const route = useRoute();
const companyStore = createModelStore<typeof Company>('base.Company', {
  storeId: `Company_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const isCreate = !route.params.id;
const ready = ref(!isCreate);
const initialValues = ref<Record<string, unknown>>({
  Timezone: browserTimezone,
});

onMounted(async () => {
  if (!isCreate) return;
  try {
    const auth = useAuthStore();
    const companyId = String((auth.identity as any)?.metadata?.activeCompanyId || '').trim();
    if (companyId && typeof (companyStore as any).Browse === 'function') {
      const row = await (companyStore as any).Browse(companyId, [
        'Id',
        'CurrencyId',
        'LanguageId',
        'CountryId',
        'Timezone',
      ]);
      if (row) {
        initialValues.value = {
          Timezone: row.Timezone || browserTimezone,
          CurrencyId: row.CurrencyId,
          LanguageId: row.LanguageId,
          CountryId: row.CountryId,
        };
      }
    }
  } catch {
    // Keep the browser timezone when the active company cannot be loaded.
  } finally {
    ready.value = true;
  }
});
</script>
