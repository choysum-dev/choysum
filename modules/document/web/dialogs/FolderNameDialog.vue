<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog :open="open" @update:open="onOpen">
    <ChoyDialogContent class="max-w-md gap-4 p-5" data-testid="document-folder-name-dialog">
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ title }}</ChoyDialogTitle>
        <ChoyDialogDescription>{{ description }}</ChoyDialogDescription>
      </ChoyDialogHeader>
      <label class="grid gap-1 text-sm">
        <span>{{ _t('Name') }}</span>
        <ChoyInput
          v-model="name"
          data-testid="document-folder-name-input"
          :placeholder="_t('Folder name')"
          @keydown.enter.prevent="submit"
        />
      </label>
      <ChoyDialogFooter>
        <ChoyButton type="button" variant="outline" :disabled="busy" @click="onOpen(false)">
          {{ _t('Cancel') }}
        </ChoyButton>
        <ChoyButton type="button" :disabled="busy || !name.trim()" data-testid="document-folder-name-submit" @click="submit">
          {{ _t('Save') }}
        </ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogDescription,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoyInput,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'FolderNameDialog' });

const { _t } = createTranslate('document', { scope: 'web/dialogs/FolderNameDialog' });

const props = defineProps<{
  open: boolean;
  title: string;
  description: string;
  initialName?: string;
  busy?: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  submit: [name: string];
}>();

const name = ref(String(props.initialName || ''));

watch(
  () => [props.open, props.initialName] as const,
  ([open, initial]) => {
    if (open) name.value = String(initial || '');
  },
);

function onOpen(value: boolean) {
  emit('update:open', value);
}

function submit() {
  const next = name.value.trim();
  if (!next || props.busy) return;
  emit('submit', next);
}
</script>
