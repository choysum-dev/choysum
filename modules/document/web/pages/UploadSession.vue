<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="sessionStore">
    <UploadSessionFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import UploadSessionFormView from '../views/UploadSessionFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type UploadSession from '@/document/service/models/upload_session';

defineOptions({ name: 'UploadSessionPage' });

const route = useRoute();
const sessionStore = createModelStore<typeof UploadSession>('document.UploadSession', {
  storeId: `UploadSession_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
