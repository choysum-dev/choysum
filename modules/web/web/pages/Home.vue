<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="title">
    <p class="text-sm text-foreground/80">{{ welcome }}</p>
  </ChoyPage>
</template>

<script setup lang="ts">
import { ChoyPage } from '@/web';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'HomePage' });

const { _t } = createTranslate('web', { scope: 'web/pages/Home' });
const title = _t('Home');
const welcome = _t('Welcome. Use the header to switch company or open preferences.');
</script>
