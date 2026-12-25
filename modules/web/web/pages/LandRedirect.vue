<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="sr-only" data-testid="land-redirect">{{ _t('Loading') }}</div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { createTranslate } from '@/web/web/i18n';
import { NO_LAND_PATH } from '@/web/web/router/resolveDefaultLandPath';
import { resolveRuntimeDefaultLandPath } from '@/web/web/router/resolveRuntimeDefaultLandPath';

const { _t } = createTranslate('web', { scope: 'web/pages/LandRedirect' });
const router = useRouter();
const authStore = useAuthStore();

onMounted(async () => {
  try {
    await authStore.ensureAuthReady();
    if (!authStore.isAuthenticated) {
      await router.replace({ name: 'login' });
      return;
    }
    await authStore.loadPermissionState(false);
    const target = resolveRuntimeDefaultLandPath();
    await router.replace(!target || target === '/land' ? NO_LAND_PATH : target);
  } catch {
    await router.replace(NO_LAND_PATH);
  }
});
</script>
