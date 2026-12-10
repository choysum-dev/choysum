<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    :action-ids="{
      create: followerActions.create,
      edit: followerActions.edit,
      copy: followerActions.copy,
      delete: followerActions.delete,
    }"
    v-on="$attrs"
  >
    <ChoySection :title="_t('Related Record')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Model" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyReferenceField :store="store" prop="ResId" model-prop="Model" :rules="requiredRules" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Subscription')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="UserId" :rules="requiredRules" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="SubtypeId" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField :store="store" prop="CompanyId" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Follower from '@/message/service/models/follower';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoyReferenceField,
  ChoySection,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { followerActions } from './follower_actions';

defineOptions({ name: 'FollowerFormView', inheritAttrs: true });
const { _t } = createTranslate('message', { scope: 'web/views/FollowerFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Follower>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'FollowerFormView');
const { recordId, viewMode } = props;
</script>
