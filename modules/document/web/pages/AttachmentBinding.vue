<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="bindingStore">
    <AttachmentBindingFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import AttachmentBindingFormView from '../views/AttachmentBindingFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type AttachmentBinding from '@/document/service/models/attachment_binding';

defineOptions({ name: 'AttachmentBindingPage' });

const route = useRoute();
const bindingStore = createModelStore<typeof AttachmentBinding>('document.AttachmentBinding', {
  storeId: `AttachmentBinding_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
