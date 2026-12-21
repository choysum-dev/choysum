<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyBooleanField
    :binding="binding"
    :label="label"
    widget="switch"
    :readonly="readonly"
    hide-help
    render-mode="form"
    data-testid="role-ui-access-switch"
  />
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ChoyBooleanField } from '@/web';
import { useStandaloneField } from '@/web/web/composables/useField';

defineOptions({ name: 'RoleUiAccessSwitch' });

const props = defineProps<{
  modelValue: boolean;
  label: string;
  name: string;
  readonly?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const local = ref(!!props.modelValue);
watch(
  () => props.modelValue,
  (value) => {
    local.value = !!value;
  },
);

const binding = useStandaloneField({
  value: local,
  prop: props.name || 'allow',
});

watch(local, (value) => {
  const next = !!value;
  if (next === !!props.modelValue) return;
  emit('update:modelValue', next);
});
</script>
