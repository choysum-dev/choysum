<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Last-tab host for ChoyFormAuditSection. Must sit inside ChoyTabs.
  The tab label is Audit Information; the section heading stays hidden.
-->
<template>
  <ChoyTab :label="_t('Audit Information')" :value="value">
    <ChoyFormAuditSection :store="store" hide-title />
  </ChoyTab>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import ChoyTab from '@/web/web/components/layout/ChoyTab.vue';
import ChoyFormAuditSection from './ChoyFormAuditSection.vue';

defineOptions({ name: 'ChoyFormAuditTab' });

const { _t } = createTranslate('web', { scope: 'web/components/view/ChoyFormAuditTab' });

withDefaults(
  defineProps<{
    store: ModelStore<any>;
    /** Tab value registered with the parent ChoyTabs host. */
    value?: string;
  }>(),
  { value: 'audit' },
);
</script>
