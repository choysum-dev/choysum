<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<script setup lang="ts">
import { DialogRoot } from "reka-ui"

const open = defineModel<boolean>("open", { default: false })

withDefaults(
  defineProps<{
    /** When false, page behind the sheet stays interactive (no modal layer). */
    modal?: boolean
  }>(),
  {
    modal: true,
  },
)
</script>

<template>
  <DialogRoot v-model:open="open" data-slot="sheet" :modal="modal">
    <slot />
  </DialogRoot>
</template>
