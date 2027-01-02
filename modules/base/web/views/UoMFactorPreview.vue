<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <p
    v-if="caption"
    class="mt-3 text-sm text-muted-foreground"
    data-testid="uom-form-factor-preview"
  >
    {{ caption }}
  </p>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import { createModelStore } from '@/web/web/stores/registry';
import { relationId, uomFactorPreviewText } from './uomFormHelpers';

defineOptions({ name: 'UoMFactorPreview' });
const { _t } = createTranslate('base', { scope: 'web/views/UoMFormView' });
const props = defineProps<{ formData?: Record<string, unknown> }>();
const referenceByCategory = reactive<Record<string, string>>({});
const pendingCategories = new Set<string>();

function categoryKey(formData: Record<string, unknown> | undefined): string {
  return relationId(formData?.CategoryId);
}

async function hydrateReference(formData: Record<string, unknown> | undefined): Promise<void> {
  const categoryId = categoryKey(formData);
  if (!categoryId || referenceByCategory[categoryId] || pendingCategories.has(categoryId)) return;
  pendingCategories.add(categoryId);
  try {
    const uomStore = createModelStore('base.UoM');
    const result = await (uomStore as any).Search(
      { And: [['CategoryId', '=', categoryId], ['IsReference', '=', true]] },
      { fields: ['Id', 'Name'], limit: 1 },
    );
    const rows = Array.isArray(result?.rows) ? result.rows : Array.isArray(result) ? result : [];
    const name = String(rows[0]?.Name ?? '').trim();
    if (name) referenceByCategory[categoryId] = name;
  } catch {
    // Preview stays empty when Search is unavailable (FE unit stubs).
  } finally {
    pendingCategories.delete(categoryId);
  }
}

const caption = computed(() => {
  const formData = props.formData;
  const categoryId = categoryKey(formData);
  const hasCategory = !!categoryId || !!(formData?.CategoryId && typeof formData.CategoryId === 'object');
  const referenceName =
    formData?.IsReference === true
      ? String(formData?.Name ?? '').trim() || referenceByCategory[categoryId]
      : referenceByCategory[categoryId];
  const preview = uomFactorPreviewText({
    unitName: formData?.Name,
    factor: formData?.Factor,
    isReference: formData?.IsReference,
    referenceName,
    hasCategory,
  });
  if (preview.kind === 'need-category') return hasCategory || formData ? _t('Select a category to preview conversion.') : '';
  if (preview.kind === 'need-reference') return _t('This category has no reference unit yet.');
  if (preview.kind === 'reference') return _t('This unit is the category reference. Factor is 1.');
  if (preview.kind === 'factor') return `1 ${preview.unitName} = ${preview.factor} ${preview.referenceName}`;
  return '';
});

watch(
  () => props.formData,
  formData => {
    void hydrateReference(formData);
  },
  { immediate: true, deep: true },
);
</script>
