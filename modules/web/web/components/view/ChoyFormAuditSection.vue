<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Optional readonly BaseModel audit block: created/updated actor+time.
  Deleted At / Deleted By render only when the model soft-delete lifecycle is on.
  Forms may also declare the same fields by hand.
  hideTitle omits the section heading when a host tab already labels the block.
-->
<template>
  <ChoySection :title="sectionTitle" data-testid="choy-form-audit-section">
    <ChoyGrid>
      <ChoyCol>
        <ChoyDatetimeField :store="store" prop="CreatedAt" :readonly="true" />
      </ChoyCol>
      <ChoyCol>
        <ChoyManyToOneIdField :store="store" prop="CreatedUid" :readonly="true" />
      </ChoyCol>
      <ChoyCol>
        <ChoyDatetimeField :store="store" prop="UpdatedAt" :readonly="true" />
      </ChoyCol>
      <ChoyCol>
        <ChoyManyToOneIdField :store="store" prop="UpdatedUid" :readonly="true" />
      </ChoyCol>
      <ChoyCol v-if="showDeleteAudit">
        <ChoyDatetimeField :store="store" prop="DeletedAt" :readonly="true" />
      </ChoyCol>
      <ChoyCol v-if="showDeleteAudit">
        <ChoyManyToOneIdField :store="store" prop="DeletedUid" :readonly="true" />
      </ChoyCol>
    </ChoyGrid>
  </ChoySection>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import ChoySection from '@/web/web/components/layout/ChoySection.vue';
import ChoyGrid from '@/web/web/components/layout/ChoyGrid.vue';
import ChoyCol from '@/web/web/components/layout/ChoyCol.vue';
import ChoyDatetimeField from '@/web/web/components/field/ChoyDatetimeField.vue';
import ChoyManyToOneIdField from '@/web/web/components/field/ChoyManyToOneIdField.vue';
import { storeSoftDeleteEnabled } from './storeSoftDeleteEnabled';

defineOptions({ name: 'ChoyFormAuditSection' });

const { _t } = createTranslate('web', { scope: 'web/components/view/ChoyFormAuditSection' });

const props = withDefaults(
  defineProps<{
    store: ModelStore<any>;
    /** Omit the section heading when the host already labels the block (e.g. a tab). */
    hideTitle?: boolean;
  }>(),
  { hideTitle: false },
);

const sectionTitle = computed(() => (props.hideTitle ? undefined : _t('Audit Information')));
const showDeleteAudit = computed(() => storeSoftDeleteEnabled(props.store));
</script>
