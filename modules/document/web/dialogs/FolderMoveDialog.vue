<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog :open="open" @update:open="onOpen">
    <ChoyDialogContent class="max-w-md gap-4 p-5" data-testid="document-folder-move-dialog">
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ dialogTitle }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{ dialogDescription }}
        </ChoyDialogDescription>
      </ChoyDialogHeader>
      <div class="max-h-72 overflow-auto rounded-md border p-2">
        <ChoyModelTree
          model="document.Folder"
          parent-field="ParentId"
          label-field="Name"
          show-all
          :all-label="_t('Library root')"
          :aria-label="_t('Destination folder')"
          :exclude-ids="excludeIds"
          v-model:selected-key="selectedKey"
        />
      </div>
      <ChoyDialogFooter>
        <ChoyButton type="button" variant="outline" :disabled="busy" @click="onOpen(false)">
          {{ _t('Cancel') }}
        </ChoyButton>
        <ChoyButton
          type="button"
          :disabled="busy || !selectedKey"
          data-testid="document-folder-move-submit"
          @click="submit"
        >
          {{ _t('Move') }}
        </ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogDescription,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoyModelTree,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'FolderMoveDialog' });

const { _t } = createTranslate('document', { scope: 'web/dialogs/FolderMoveDialog' });

const props = defineProps<{
  open: boolean;
  busy?: boolean;
  folderId?: string;
  title?: string;
  description?: string;
}>();

const dialogTitle = computed(() => String(props.title || '').trim() || _t('Move folder'));
const dialogDescription = computed(
  () =>
    String(props.description || '').trim() ||
    _t('Choose a destination folder. The library root is allowed.'),
);

const excludeIds = computed(() => {
  const id = String(props.folderId || '').trim();
  return id ? [id] : [];
});

const emit = defineEmits<{
  'update:open': [value: boolean];
  submit: [parentId: string | null];
}>();

const selectedKey = ref<string | null>('all');

watch(
  () => props.open,
  open => {
    if (open) selectedKey.value = 'all';
  },
);

function onOpen(value: boolean) {
  emit('update:open', value);
}

function submit() {
  if (props.busy) return;
  const key = String(selectedKey.value || '').trim();
  if (!key) return;
  if (excludeIds.value.includes(key)) return;
  emit('submit', key === 'all' ? null : key);
}
</script>
