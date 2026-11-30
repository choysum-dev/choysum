<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    v-if="hasIoMenu || $slots['title-menu'] || $slots.default || menuTitle"
    class="choy-page__title-actions flex min-w-0 shrink-0 items-center gap-1"
  >
    <!-- Title is identity only; IO / title-menu open from the adjacent ⋮ trigger. -->
    <ChoyCopyablePageTitle
      v-if="menuTitle"
      :id="menuTitleId || undefined"
      :text="menuTitle"
      :class="menuTitleClass"
    />
    <ChoyPageIoMenu
      v-if="hasIoMenu || $slots['title-menu']"
      :action-import="hasIoMenu ? actionImport : false"
      :action-export="hasIoMenu ? actionExport : false"
      :action-import-upload-hint="hasIoMenu ? actionImportUploadHint : undefined"
      :action-import-column-mapping="hasIoMenu ? actionImportColumnMapping : undefined"
      :action-list-ref="hasIoMenu ? actionListRef : undefined"
      :action-company-id="hasIoMenu ? actionCompanyId : undefined"
      :store="store"
    >
      <slot name="title-menu" />
    </ChoyPageIoMenu>
    <slot />
  </div>
</template>

<script setup lang="ts">
import ChoyCopyablePageTitle from './ChoyCopyablePageTitle.vue';
import ChoyPageIoMenu from './ChoyPageIoMenu.vue';
import type { PageIoMenuListRef } from './ChoyPageIoMenu.vue';
import type { ClassValue } from '../../lib/utils';

/**
 * Shared title + ⋮ IO cluster for ChoyPage and view chrome.
 * `#title-menu` items land inside the ⋮ menu; default slot stays beside the cluster.
 * When `menuTitle` is set (View Action Bar), the title is click-to-copy; the menu
 * uses the default EllipsisVertical trigger next to it.
 */
defineProps<{
  hasIoMenu: boolean;
  actionImport: boolean;
  actionExport: boolean;
  actionImportUploadHint?: string;
  actionImportColumnMapping?: Record<string, string>;
  actionListRef?: PageIoMenuListRef | null;
  actionCompanyId?: string;
  store?: { storeId?: string; fullModelName?: string; state?: { result?: { total?: number } } };
  /** When set, render the page title beside the ⋮ menu (View chrome). */
  menuTitle?: string | null;
  menuTitleId?: string | null;
  menuTitleClass?: ClassValue;
}>();
</script>
