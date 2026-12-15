<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoySearchView :store="store" :initial-emit="true" @query-update="onQueryUpdate as any" />
</template>

<script setup lang="ts">
import type User from '@/auth/service/models/user/user';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type { QueryUpdatePayload } from '@/web/web/query/types';
import { ChoySearchView } from '@/web';

const props = defineProps<{ store: ModelStore<User> }>();
const { store } = props;

defineOptions({ name: 'UserSearchView' });

const emit = defineEmits<{ (e: 'query-update', payload: QueryUpdatePayload<User>): void }>();

/**
 * Forward the inner search view query event to parent list containers.
 */
function onQueryUpdate(payload: QueryUpdatePayload<User>) {
  emit('query-update', payload);
}
</script>
