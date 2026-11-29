<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="sandbox-record-demo-dialog max-w-md gap-4 p-5"
      data-testid="sandbox-record-demo-dialog"
    >
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ _t('Sandbox action dialog') }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{
            _t(
              'Kitchen-sink demo of openDialog (global stack) opened from List secondary or Form statusbar.',
            )
          }}
        </ChoyDialogDescription>
      </ChoyDialogHeader>

      <div class="space-y-2 text-sm text-muted-foreground" data-testid="sandbox-record-demo-dialog-body">
        <p v-if="recordId">{{ _t('Record: %s', recordId) }}</p>
        <p v-if="summary">{{ summary }}</p>
        <p v-else-if="!recordId">{{ _t('No record context (opened from List).') }}</p>
      </div>

      <ChoyDialogFooter>
        <ChoyButton type="button" variant="outline" data-testid="sandbox-record-demo-dialog-close" @click="visible = false">
          {{ _t('Close') }}
        </ChoyButton>
        <ChoyActionButton type="button" data-testid="sandbox-record-demo-dialog-confirm" @execute="visible = false">
          {{ _t('Confirm') }}
        </ChoyActionButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  ChoyActionButton,
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogDescription,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'SandboxRecordDemoDialog' });

const { _t } = createTranslate('sandbox', { scope: 'web/dialogs/SandboxRecordDemoDialog' });

/** Hosted by ChoyDialogHost via openDialog (modelValue, not local v-model:open). */
const props = defineProps<{
  modelValue: boolean;
  /** Optional Form record id shown in the body. */
  recordId?: string;
  /** Optional one-line summary (e.g. Title / NameChar). */
  summary?: string;
}>();

const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const visible = computed({
  get: () => props.modelValue,
  set: v => emit('update:modelValue', v),
});
</script>
