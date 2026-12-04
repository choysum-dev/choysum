<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Re-provides form-root over the mapping UiModelStore so ChoySelectionField
  (via useField) does not read/write the parent ImportPanel upload FormView.
-->
<script setup lang="ts">
import { provide, toRef } from 'vue';
import type { UiModelStore } from '@/web/web/stores/uiModelStore';

defineOptions({ name: 'ImportReviewMappingFormRoot' });

const props = defineProps<{
  store: UiModelStore;
}>();

const storeRef = toRef(props, 'store');

provide('form-root', {
  get mode() {
    return 'edit' as const;
  },
  get draft() {
    return storeRef.value.getValues();
  },
  getField(path: string) {
    return storeRef.value.getField(path);
  },
  setField(path: string, value: unknown) {
    storeRef.value.setField(path, value);
  },
  onChange(_cb: (nextDraft: unknown) => void) {},
});
</script>

<template>
  <slot />
</template>
