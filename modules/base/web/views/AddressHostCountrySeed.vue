<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <span class="hidden" aria-hidden="true" data-testid="address-host-country-seed" />
</template>

<script setup lang="ts">
import { inject, ref, watch } from 'vue';
import { relationId } from './addressPicker';

defineOptions({ name: 'AddressHostCountrySeed', inheritAttrs: false });

const props = defineProps<{
  country?: Record<string, unknown> | string | null;
  formData?: Record<string, unknown>;
  recordId?: string;
  enabled?: boolean;
}>();

const formRoot = inject<{
  getField?: (path: string) => unknown;
  setField?: (path: string, value: unknown) => void;
} | null>('form-root', null);

const followedHostId = ref('');
const overridden = ref(false);

/** Read the nested address country currently on the form. */
function currentCountryId(): string {
  return relationId(formRoot?.getField?.('CountryId')) || relationId(props.formData?.CountryId);
}

/** Host country row written onto an empty or still-following address country. */
function hostCountryRow(hostId: string): Record<string, unknown> {
  return props.country && typeof props.country === 'object'
    ? { ...(props.country as Record<string, unknown>), Id: hostId }
    : { Id: hostId };
}

/** Copy the host country onto a new address, and keep following until the user overrides it. */
function seedEmptyCountry() {
  if (props.enabled === false) return;
  if (!formRoot?.setField) return;
  const hostId = relationId(props.country);
  const recordId = String(props.recordId || '').trim();
  const currentId = currentCountryId();

  if (recordId) {
    if (!String(props.formData?.Id || formRoot.getField?.('Id') || '').trim()) return;
    if (currentId || !hostId) return;
    formRoot.setField('CountryId', hostCountryRow(hostId));
    return;
  }

  if (currentId && followedHostId.value && currentId !== followedHostId.value) {
    overridden.value = true;
  }
  if (!currentId) overridden.value = false;
  if (overridden.value || !hostId) return;
  if (currentId && currentId !== followedHostId.value && followedHostId.value) return;
  if (currentId === hostId) {
    followedHostId.value = hostId;
    return;
  }
  formRoot.setField('CountryId', hostCountryRow(hostId));
  followedHostId.value = hostId;
}

watch(
  () => [props.enabled, props.country, props.recordId, props.formData, currentCountryId()],
  () => seedEmptyCountry(),
  { immediate: true, deep: true, flush: 'post' },
);
</script>
