// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { shallowRef, watch, type Ref } from 'vue';
import type { UiModelStore } from '@/web/web/stores/uiModelStore';
import {
  createImportReviewMappingStore,
  type ImportReviewFieldOption,
} from '@/web/web/dialogs/import/importReviewMappingStore';

export type UseImportReviewMappingFormOptions = {
  headers: Ref<string[]>;
  fieldOptions: Ref<ImportReviewFieldOption[]>;
  mapping: Ref<Record<string, string>>;
};

/**
 * Panel-owned mapping UiModelStore for the import ReviewGrid FormView.
 * Rebuilds when CSV headers or catalog options change; seeds from parent mapping.
 */
export function useImportReviewMappingForm(opts: UseImportReviewMappingFormOptions) {
  const mappingFormStore = shallowRef<UiModelStore | null>(null);
  const mappingPropByHeader = shallowRef<Record<string, string>>({});
  let storeSeq = 0;

  function rebuildMappingFormStore(): void {
    const headers = opts.headers.value ?? [];
    if (!headers.length) {
      mappingFormStore.value = null;
      mappingPropByHeader.value = {};
      return;
    }
    storeSeq += 1;
    const built = createImportReviewMappingStore({
      headers,
      fieldOptions: opts.fieldOptions.value,
      mapping: opts.mapping.value,
      storeId: `ui-model:import-review-mapping:${storeSeq}`,
    });
    mappingPropByHeader.value = built.propByHeader;
    mappingFormStore.value = built.store;
  }

  function disposeMappingForm(): void {
    mappingFormStore.value = null;
    mappingPropByHeader.value = {};
  }

  watch(
    () =>
      `${(opts.headers.value ?? []).join('\0')}\n${(opts.fieldOptions.value ?? [])
        .map(o => `${o.value}\0${o.label}`)
        .join('\n')}`,
    () => {
      rebuildMappingFormStore();
    },
    { immediate: true },
  );

  return {
    mappingFormStore,
    mappingPropByHeader,
    rebuildMappingFormStore,
    disposeMappingForm,
  };
}
