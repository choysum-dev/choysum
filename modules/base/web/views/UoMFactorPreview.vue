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

type ReferenceLookup = {
  status: 'pending' | 'ready' | 'failed';
  id: string;
  name: string;
};

defineOptions({ name: 'UoMFactorPreview' });
const { _t } = createTranslate('base', { scope: 'web/views/UoMFormView' });
const props = defineProps<{ formData?: Record<string, unknown> }>();
const lookups = reactive<Record<string, ReferenceLookup>>({});

function categoryKey(formData: Record<string, unknown> | undefined): string {
  return relationId(formData?.CategoryId);
}

function factorIsOne(value: unknown): boolean {
  const raw = String(value ?? '').trim();
  if (!raw) return true;
  const n = Number(raw);
  return Number.isFinite(n) ? n === 1 : raw === '1';
}

async function hydrateReference(formData: Record<string, unknown> | undefined): Promise<void> {
  const categoryId = categoryKey(formData);
  if (!categoryId) return;
  const current = lookups[categoryId];
  if (current?.status === 'pending' || current?.status === 'ready') return;
  lookups[categoryId] = { status: 'pending', id: '', name: '' };
  try {
    const uomStore = createModelStore('base.UoM');
    const result = await (uomStore as any).Search(
      { And: [['CategoryId', '=', categoryId], ['IsReference', '=', true]] },
      { fields: ['Id', 'Name'], limit: 1 },
    );
    const rows = Array.isArray(result?.rows) ? result.rows : Array.isArray(result) ? result : [];
    lookups[categoryId] = {
      status: 'ready',
      id: String(rows[0]?.Id ?? '').trim(),
      name: String(rows[0]?.Name ?? '').trim(),
    };
  } catch {
    lookups[categoryId] = { status: 'failed', id: '', name: '' };
  }
}

const caption = computed(() => {
  const formData = props.formData;
  const categoryId = categoryKey(formData);
  const lookup = categoryId ? lookups[categoryId] : undefined;
  const persistedName = lookup?.status === 'ready' ? lookup.name : '';
  const persistedId = lookup?.status === 'ready' ? lookup.id : '';
  const draftName = String(formData?.Name ?? '').trim();
  const draftId = relationId(formData?.Id);
  const draftIsReference = formData?.IsReference === true;
  const conflictingReference = draftIsReference && !!persistedId && draftId !== persistedId;
  const preview = uomFactorPreviewText({
    unitName: formData?.Name,
    factor: formData?.Factor,
    isReference: draftIsReference && !conflictingReference,
    referenceName: persistedName || (draftIsReference ? draftName : ''),
    hasCategory: !!categoryId,
  });
  if (!categoryId) return '';
  if (!lookup || lookup.status === 'pending') return '';
  if (lookup.status === 'failed') return _t('Could not load the category reference unit.');
  if (preview.kind === 'need-reference') return _t('This category has no reference unit yet.');
  if (preview.kind === 'reference') {
    return factorIsOne(formData?.Factor)
      ? _t('This unit is the category reference. Factor is 1.')
      : _t('Reference unit factor must be 1.');
  }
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
