<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="sandbox-record-kanban-view flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <div class="sr-only" aria-hidden="true">
      <ChoyVirtualField :store="store" prop="Title" />
      <ChoyVirtualField :store="store" prop="Code" />
      <ChoyVirtualField :store="store" prop="State" />
      <ChoyVirtualField :store="store" prop="IsActive" />
      <ChoyVirtualField :store="store" prop="Sequence" />
      <ChoyVirtualField :store="store" prop="CategoryId.Name" />
    </div>

    <ChoyKanbanView
      :store="store"
      :show-header="showHeader"
      :forced-condition="forcedCondition"
      :create-label="_t('New')"
      :flat-lane-label="_t('All')"
      :lane-label="laneLabel"
      :map-row-to-card="rowToCard"
      :resolve-move-record-id="resolveMoveRecordId"
      @action-error="onActionError"
    >
      <template #nav>
        <ChoyModelTree
          ref="categoryTreeRef"
          model="sandbox.SandboxCategory"
          parent-field="ParentId"
          label-field="Name"
          :lazy="false"
          :default-expand-all="true"
          show-all
          :all-label="_t('All categories')"
          :aria-label="_t('Categories')"
          v-model:selected-key="selectedKey"
          @select="onSelect"
        />
      </template>

      <template #search="{ onQueryUpdate }">
        <ChoySearchView
          class="min-w-0 w-full"
          :store="store"
          :default-groups="defaultGroups"
          @query-update="onQueryUpdate"
        />
      </template>

      <template v-if="showHeader" #trailing>
        <ChoyViewSwitcher
          :aria-label="_t('View switcher')"
          :active="activeView"
          :options="viewSwitcherOptions"
          @select="onViewSelect"
        />
      </template>

      <template #card="{ card }">
        <div
          class="flex cursor-grab flex-col gap-1.5 text-xs"
        >
          <div class="flex items-center justify-between gap-3">
            <span class="truncate text-sm font-medium text-foreground">{{ cardTitle(card) }}</span>
            <span class="shrink-0 text-foreground/60">{{ cardCode(card) }}</span>
          </div>
          <div class="text-foreground/70">
            {{ _t('Category') }}: {{ cardCategory(card) || '—' }}
          </div>
          <div class="text-foreground/60">
            {{ _t('Seq') }} {{ cardSequence(card) }}
            <span v-if="!cardIsActive(card)" class="ms-2 text-amber-700">{{ _t('Inactive') }}</span>
          </div>
        </div>
      </template>

      <template #card-empty>
        <div class="text-xs opacity-60">{{ _t('No records in this lane') }}</div>
      </template>

      <template #lane-footer="{ remain, loadMore, busy }">
        <ChoyButton
          v-if="remain > 0"
          type="button"
          variant="ghost"
          size="sm"
          class="w-full"
          :disabled="busy"
          @click="loadMore()"
        >
          {{ _t('%s more', remain) }}
        </ChoyButton>
      </template>
    </ChoyKanbanView>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type SandboxRecord from '@/sandbox/service/models/sandbox_record';
import type { ModelStore } from '@/web/web/stores/modelStore';
import {
  ChoyButton,
  ChoyKanbanView,
  ChoyMessage,
  ChoyModelTree,
  ChoySearchView,
  ChoyViewSwitcher,
  ChoyVirtualField,
  useChoyViewRouteSwitch,
  type ChoyKanbanCard,
  type ChoyKanbanLane,
  type ChoyViewSwitcherOption,
} from '@/web';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import type { GroupBySpec, Lane } from '@/web/web/query/types';
import { useSandboxRecordCategoryNav } from '../composables/useSandboxRecordCategoryNav';

defineOptions({ name: 'SandboxRecordKanbanView' });
const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxRecordKanbanView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<SandboxRecord>;
    showHeader?: boolean;
  }>(),
  { showHeader: true },
);
const store = resolvePageStore(props.store, 'SandboxRecordKanbanView');
const { showHeader } = props;
const categoryTreeRef = ref<{
  collectSubtreeIds?: (id: string) => Promise<string[]>;
  hasKey?: (id: string) => Promise<boolean>;
} | null>(null);
const { selectedKey, forcedCondition, onSelect } = useSandboxRecordCategoryNav(categoryTreeRef);
const { active: activeView, defaultGroups: routeGroups, selectView: onViewSelect } =
  useChoyViewRouteSwitch({ store });

const defaultGroups = routeGroups.value as GroupBySpec<SandboxRecord>[];

const viewSwitcherOptions = computed<ChoyViewSwitcherOption[]>(() => [
  { value: 'list', label: _t('List View') },
  { value: 'kanban', label: _t('Kanban View') },
  { value: 'chart', label: _t('Chart View') },
]);

/** Map a State lane key to the Draft / Open / Done label. */
function laneLabel(lane: Pick<ChoyKanbanLane, 'key' | 'label'> | Lane): string {
  const key = String((lane as Lane).key ?? (lane as ChoyKanbanLane).key ?? '');
  const label = String((lane as Lane).label ?? (lane as ChoyKanbanLane).label ?? '');
  const raw = key || label;
  if (/^State\s*=\s*draft$/i.test(raw) || raw === 'draft') return _t('Draft');
  if (/^State\s*=\s*open$/i.test(raw) || raw === 'open') return _t('Open');
  if (/^State\s*=\s*done$/i.test(raw) || raw === 'done') return _t('Done');
  return label || raw || _t('All');
}

/** Build a kanban card from a sandbox record row. */
function rowToCard(row: unknown, index: number, laneKey: string): ChoyKanbanCard {
  const payload =
    row && typeof row === 'object' ? (row as Record<string, unknown>) : ({} as Record<string, unknown>);
  const id = String(payload.Id ?? `${laneKey}-${index}`);
  return {
    id,
    title: String(payload.Title || payload.NameChar || payload.Code || id),
    laneKey,
    payload,
  };
}

/** Resolve the persisted record id for a kanban move. */
function resolveMoveRecordId(cards: ReadonlyArray<ChoyKanbanCard>, moveCardId: string): string {
  const hit = cards.find(c => String(c.id) === String(moveCardId));
  const payload = (hit?.payload || {}) as Record<string, unknown>;
  return String(payload.Id ?? moveCardId ?? '').trim();
}

/** Read the row payload from a kanban card. */
function cardPayload(card: ChoyKanbanCard | Record<string, unknown>): Record<string, unknown> {
  if (card && typeof card === 'object' && 'payload' in card) {
    const p = (card as ChoyKanbanCard).payload;
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
  }
  return card && typeof card === 'object' ? (card as Record<string, unknown>) : {};
}

/** Card title from Title, NameChar, or Code. */
function cardTitle(card: ChoyKanbanCard): string {
  const r = cardPayload(card);
  return String(r.Title || r.NameChar || r.Code || card.title || '').trim() || _t('Untitled');
}

/** Card code subtitle. */
function cardCode(card: ChoyKanbanCard): string {
  return String(cardPayload(card).Code || '').trim();
}

/** Card sequence subtitle. */
function cardSequence(card: ChoyKanbanCard): string {
  return String(cardPayload(card).Sequence ?? '');
}

/** Whether the card row is active. */
function cardIsActive(card: ChoyKanbanCard): boolean {
  return cardPayload(card).IsActive !== false;
}

/** Card category label. */
function cardCategory(card: ChoyKanbanCard): string {
  const cat = cardPayload(card).CategoryId as { Name?: string } | undefined;
  return String(cat?.Name || '').trim();
}

type KanbanActionError = {
  action: 'load' | 'search' | 'load-more' | 'move' | 'create' | 'refresh';
  error: Error;
};

/** Surface kanban load/search failures. */
function onActionError({ action, error }: KanbanActionError) {
  if (action === 'load-more') {
    ChoyMessage.error(_t('Failed to load more'));
  } else if (action === 'move') {
    ChoyMessage.error(_t('Failed to move card'));
  } else {
    ChoyMessage.error(_t('Failed to load kanban'));
  }
  console.error(`Sandbox kanban ${action} failed:`, error);
}
</script>
