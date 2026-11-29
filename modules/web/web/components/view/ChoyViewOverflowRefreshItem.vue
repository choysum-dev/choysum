<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyAction
    :data-testid="testId"
    :disabled="disabled"
    @execute="onExecute"
  >
    <RefreshCw class="size-4" aria-hidden="true" />
    {{ label || _t('Refresh') }}
  </ChoyAction>
</template>

<script setup lang="ts">
import { RefreshCw } from 'lucide-vue-next';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'ChoyViewOverflowRefreshItem' });

const { _t } = createTranslate('web', { scope: 'web/components/view/ViewOverflowRefreshItem' });

withDefaults(
  defineProps<{
    testId?: string;
    disabled?: boolean;
    label?: string;
  }>(),
  {
    testId: 'view-overflow-refresh',
    disabled: false,
  },
);

const emit = defineEmits<{
  select: [];
}>();

function onExecute(): void {
  emit('select');
}
</script>
