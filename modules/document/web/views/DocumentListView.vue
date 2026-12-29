<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    class="document-list-view"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :keyword-fields="documentKeywordFields"
    :forced-condition="listCondition"
    :can-open-detail="canOpenDetail"
    :create-to="createTo"
    :keep-chrome-on-selection="true"
    :action-ids="{ create: documentActions.create, delete: documentActions.delete, edit: documentActions.edit }"
  >
    <template v-if="!deleted && canMoveDocuments" #selection-actions="{ selectedItems }">
      <ChoyAction
        type="button"
        :action-id="documentActions.edit"
        :can-action="canAction"
        data-testid="document-list-move"
        @execute="() => openDocumentMove(selectedItems)"
      >
        {{ _t('Move') }}
      </ChoyAction>
    </template>
    <template v-if="!deleted" #nav>
      <div class="document-folder-nav grid gap-3">
        <section class="document-nav-section">
          <h2 class="document-nav-section__title">{{ _t('Folders') }}</h2>
          <ChoyModelTree
            ref="folderTreeRef"
            model="document.Folder"
            parent-field="ParentId"
            label-field="Name"
            :default-expanded-keys="folderDefaultExpandedKeys"
            show-all
            :all-label="_t('All folders')"
            :aria-label="_t('Folders')"
            v-model:selected-key="selectedKey"
            @select="onSelect"
            @expand-change="onFolderExpandChange"
          >
            <template #node="{ id, label }">
              <span class="document-folder-node">
                <Library v-if="!id || id === 'all'" class="document-folder-node__icon" aria-hidden="true" />
                <Folder v-else class="document-folder-node__icon" aria-hidden="true" />
                <span class="document-folder-node__label">{{ label }}</span>
              </span>
            </template>
            <template v-if="!deleted && (folderActionsState.canCreate || folderActionsState.canEdit || folderActionsState.canDelete)" #node-actions="{ id, label }">
              <ChoyDropdownMenu>
                <ChoyDropdownMenuTrigger as-child>
                  <ChoyButton
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="document-folder-actions-trigger"
                    :aria-label="_t('Folder actions')"
                    data-testid="document-folder-actions"
                    @click.stop
                  >
                    <MoreVertical class="size-3.5" aria-hidden="true" />
                  </ChoyButton>
                </ChoyDropdownMenuTrigger>
                <ChoyDropdownMenuContent align="end" class="min-w-[10rem]">
                  <ChoyDropdownMenuItem
                    v-if="folderActionsState.canCreate"
                    data-testid="document-folder-create"
                    @click="folderActionsState.openCreate(folderParentId(id))"
                  >
                    {{ _t('New folder') }}
                  </ChoyDropdownMenuItem>
                  <template v-if="id && id !== 'all'">
                    <ChoyDropdownMenuItem
                      v-if="folderActionsState.canEdit"
                      data-testid="document-folder-rename"
                      @click="folderActionsState.openRename(String(id), String(label || ''))"
                    >
                      {{ _t('Rename') }}
                    </ChoyDropdownMenuItem>
                    <ChoyDropdownMenuItem
                      v-if="folderActionsState.canEdit"
                      data-testid="document-folder-move"
                      @click="folderActionsState.openMove(String(id))"
                    >
                      {{ _t('Move') }}
                    </ChoyDropdownMenuItem>
                    <ChoyDropdownMenuItem
                      v-if="folderActionsState.canDelete"
                      data-testid="document-folder-delete"
                      @click="folderActionsState.deleteFolder(String(id), String(label || ''))"
                    >
                      {{ _t('Delete') }}
                    </ChoyDropdownMenuItem>
                  </template>
                </ChoyDropdownMenuContent>
              </ChoyDropdownMenu>
            </template>
          </ChoyModelTree>
        </section>
        <section class="document-nav-section" data-testid="document-tag-filter">
          <h2 class="document-nav-section__title">{{ _t('Tags') }}</h2>
          <div ref="tagPickerRef" class="document-tag-picker relative px-1">
            <div class="document-tag-picker__search relative">
              <div
                class="document-tag-picker__shell flex min-h-control w-full items-center rounded-md border border-input bg-transparent px-2 py-1 shadow-xs"
                @click="focusTagQuery"
              >
                <input
                  ref="tagQueryInputRef"
                  v-model="tagQuery"
                  type="text"
                  class="document-tag-picker__input min-w-0 flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground"
                  :placeholder="_t('Filter tags')"
                  :aria-label="_t('Filter tags')"
                  :aria-expanded="tagSuggestOpen ? 'true' : 'false'"
                  aria-autocomplete="list"
                  data-testid="document-tag-filter-input"
                  autocomplete="off"
                  @focus="onTagQueryFocus"
                  @input="onTagQueryInput"
                  @keydown="onTagQueryKeydown"
                />
              </div>
              <ul
                v-if="tagSuggestOpen"
                class="document-tag-picker__menu absolute inset-x-0 top-[calc(100%+0.25rem)] z-20 m-0 max-h-48 list-none overflow-auto rounded-md border border-border bg-popover p-1 shadow-md"
                role="listbox"
                :aria-label="_t('Tags')"
                data-testid="document-tag-filter-menu"
              >
                <li
                  v-if="!tagSearchPending && !tagSuggestions.length"
                  class="document-tag-picker__empty px-2 py-1.5 text-xs text-muted-foreground"
                >
                  {{ _t('No matching tags') }}
                </li>
                <li
                  v-for="tag in tagSuggestions"
                  :key="tag.Id"
                  role="option"
                >
                  <button
                    type="button"
                    class="document-tag-picker__option flex w-full cursor-pointer items-center rounded-sm border-0 bg-transparent px-2 py-1.5 text-start text-sm hover:bg-muted"
                    :data-testid="`document-tag-option-${tag.Id}`"
                    @mousedown.prevent
                    @click="pickSuggestedTag(tag)"
                  >
                    {{ tag.Name || tag.Id }}
                  </button>
                </li>
              </ul>
            </div>
            <ul
              v-if="selectedTags.length"
              class="document-tag-selected m-0 mt-1 flex list-none flex-wrap items-center gap-1 p-0"
              data-testid="document-tag-selected"
            >
              <li
                v-for="tag in selectedTags"
                :key="tag.Id"
                class="document-tag-selected__item max-w-full min-w-0"
                :data-testid="`document-tag-filter-${tag.Id}`"
              >
                <ChoyBadge
                  variant="default"
                  class="document-tag-chip choy-m2m-tags__tag choy-m2m-tags__tag--primary max-w-full gap-1 border-primary bg-primary/10 pe-1 font-normal text-primary hover:border-primary hover:bg-primary/15"
                >
                  <span class="document-tag-chip__label min-w-0 truncate">{{ tag.Name || tag.Id }}</span>
                  <button
                    type="button"
                    class="document-tag-chip__remove inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center appearance-none border-0 bg-transparent p-0 text-inherit opacity-70 hover:opacity-100"
                    :aria-label="_t('Remove')"
                    data-testid="document-tag-filter-remove"
                    @click.stop="removeTag(tag.Id)"
                  >
                    <X class="size-3" aria-hidden="true" />
                  </button>
                </ChoyBadge>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </template>

    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyBinaryField
      :store="store"
      prop="File"
      table-class="max-w-[18rem]"
      :v-column-props="{ minWidth: 180 }"
    />
    <ChoyManyToManyTagsField
      :store="store"
      prop="Tags"
      readonly
      :tag-label-field="['Name', 'Id']"
      v-on="tagClickListeners"
    />
    <ChoyManyToOneField
      :store="store"
      prop="FolderId"
      :value-clickable="deleted ? false : 'auto'"
      @value-click="onFolderValueClick"
    >
      <ChoyVarcharField :store="store" prop="FolderId.Name" :label="_t('Folder')" />
    </ChoyManyToOneField>
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
    <ChoyDatetimeField prop="UpdatedAt" mode="datetime" :store="store" />
    <ChoyDatetimeField v-if="deleted" prop="DeletedAt" mode="datetime" :store="store" />
  </ChoyListView>

  <template v-if="!deleted">
    <FolderNameDialog
      v-model:open="folderActionsState.nameDialogOpen"
      :title="folderActionsState.nameDialogTitle"
      :description="folderActionsState.nameDialogDescription"
      :initial-name="folderActionsState.activeFolderName"
      :busy="folderActionsState.nameDialogBusy"
      @submit="folderActionsState.submitName"
    />
    <FolderMoveDialog
      v-model:open="folderActionsState.moveDialogOpen"
      :busy="folderActionsState.moveDialogBusy"
      :folder-id="folderActionsState.activeFolderId"
      @submit="folderActionsState.submitMove"
    />
    <FolderMoveDialog
      v-model:open="documentMoveOpen"
      :busy="documentMoveBusy"
      :title="_t('Move documents')"
      :description="_t('Choose a destination folder. The library root is allowed.')"
      @submit="submitDocumentMove"
    />
  </template>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChoyMessage, stripConnectErrorMessage } from '@/web';
import { Folder, Library, MoreVertical, X } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Document from '@/document/service/models/document';
import type { ValueClickPayload } from '@/web/web/components/field/manyToOneTypes';
import { condition, type QueryCondition } from '@/core/service/api/query';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyAction,
  ChoyBadge,
  ChoyBinaryField,
  ChoyButton,
  ChoyDatetimeField,
  ChoyDropdownMenu,
  ChoyDropdownMenuContent,
  ChoyDropdownMenuItem,
  ChoyDropdownMenuTrigger,
  ChoyListView,
  ChoyManyToManyTagsField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyModelTree,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { documentActions, documentOpenDetailAction } from './document_actions';
import { useDocumentFolderNav } from '../composables/useDocumentFolderNav';
import { useDocumentFolderBreadcrumb } from '../composables/useDocumentFolderBreadcrumb';
import { useDocumentFolderActions } from '../composables/useDocumentFolderActions';
import { useDocumentTagFilter } from '../composables/useDocumentTagFilter';
import { useDocumentFolderExpand } from '../composables/useDocumentFolderExpand';
import FolderNameDialog from '../dialogs/FolderNameDialog.vue';
import FolderMoveDialog from '../dialogs/FolderMoveDialog.vue';

defineOptions({ name: 'DocumentListView', inheritAttrs: true });

const { _t } = createTranslate('document', { scope: 'web/views/DocumentListView' });
const props = defineProps<{ store?: ModelStore<Document>; deleted?: boolean }>();
const store = resolvePageStore(props.store, 'DocumentListView');
const { listRef, expose } = useListViewExpose<Document>();
defineExpose(expose);
const { canAction } = usePermission();
const deleted = computed(() => Boolean(props.deleted));
const libraryNavEnabled = computed(() => !deleted.value);
const folderTreeRef = ref<{
  collectSubtreeIds?: (id: string) => Promise<string[]>;
  hasKey?: (id: string) => Promise<boolean>;
  reload?: () => Promise<void> | void;
  getExpandedKeys?: () => string[];
  setExpandedKeys?: (keys: string[]) => void;
} | null>(null);
const {
  defaultExpandedKeys: folderDefaultExpandedKeys,
  onExpandChange: onFolderExpandChange,
} = useDocumentFolderExpand();
const { selectedKey, forcedCondition, onSelect, refreshSubtree } = useDocumentFolderNav(folderTreeRef, {
  enabled: libraryNavEnabled,
});
const { refresh: refreshFolderBreadcrumb } = useDocumentFolderBreadcrumb(selectedKey, {
  enabled: libraryNavEnabled,
});
const { selectedTags, tagSuggestions, tagCondition, addTag, removeTag, selectTag, searchTags } =
  useDocumentTagFilter({ enabled: libraryNavEnabled });
const tagPickerRef = ref<HTMLElement | null>(null);
const tagQueryInputRef = ref<HTMLInputElement | null>(null);
const tagQuery = ref('');
const tagSuggestOpen = ref(false);
const tagSearchPending = ref(false);
let tagSearchTimer: ReturnType<typeof setTimeout> | null = null;
let tagSearchSeq = 0;
const folderActionsState = useDocumentFolderActions({
  treeRef: folderTreeRef,
  onChanged: async () => {
    await refreshSubtree();
    await refreshFolderBreadcrumb();
    await expose.refresh();
  },
});

const canMoveDocuments = computed(() => canAction(documentActions.edit));
const documentKeywordFields = ['Name', 'FileName'];
const documentMoveOpen = ref(false);
const documentMoveBusy = ref(false);
const pendingMoveIds = ref<string[]>([]);
const tagClickListeners = computed(() => (deleted.value ? {} : { tagClick: onTagClick }));

const listCondition = computed((): QueryCondition<any> | undefined => {
  const parts: QueryCondition<any>[] = [];
  if (forcedCondition.value) parts.push(forcedCondition.value);
  if (!deleted.value && tagCondition.value) parts.push(tagCondition.value);
  if (deleted.value) parts.push(condition({ And: [['DeletedAt', 'is not', null]] }));
  if (!parts.length) return undefined;
  if (parts.length === 1) return parts[0];
  return condition({ And: parts });
});

const createTo = computed(() => {
  if (deleted.value) return false;
  const folder = String(selectedKey.value || '').trim();
  if (!folder || folder === 'all') return undefined;
  return { path: '/document/documents/new', query: { folder } };
});

function canOpenDetail() {
  return canAction(documentOpenDetailAction);
}

function folderParentId(id: unknown): string | null {
  const key = String(id || '').trim();
  if (!key || key === 'all') return null;
  return key;
}

function onFolderValueClick(payload: ValueClickPayload): void {
  payload.event?.stopPropagation?.();
  payload.event?.preventDefault?.();
  if (deleted.value) return;
  const id = String(payload.id || '').trim();
  if (!id) return;
  selectedKey.value = id;
}

function onTagClick(payload: { id?: string; event?: Event }): void {
  payload.event?.stopPropagation?.();
  payload.event?.preventDefault?.();
  if (deleted.value) return;
  const id = String(payload.id || '').trim();
  if (!id) return;
  selectTag(id);
}

async function runTagSearch(): Promise<void> {
  const seq = ++tagSearchSeq;
  tagSearchPending.value = true;
  try {
    await searchTags(tagQuery.value);
  } finally {
    if (seq === tagSearchSeq) tagSearchPending.value = false;
  }
}

function queueTagSearch(): void {
  if (tagSearchTimer) clearTimeout(tagSearchTimer);
  tagSearchPending.value = true;
  tagSearchTimer = setTimeout(() => {
    tagSearchTimer = null;
    void runTagSearch();
  }, 160);
}

function onTagQueryFocus(): void {
  tagSuggestOpen.value = true;
  void runTagSearch();
}

function onTagQueryInput(): void {
  tagSuggestOpen.value = true;
}

function closeTagSuggestions(): void {
  tagSuggestOpen.value = false;
}

function focusTagQuery(): void {
  const input = tagQueryInputRef.value;
  if (!input) return;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (active !== (input as unknown as Element)) {
    input.focus();
    return;
  }
  if (!tagSuggestOpen.value) onTagQueryFocus();
}

function pickSuggestedTag(tag: { Id: string; Name: string }): void {
  addTag(tag.Id, tag.Name);
  closeTagSuggestions();
  tagQuery.value = '';
}

function onTagQueryKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    closeTagSuggestions();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const first = tagSuggestions.value[0];
    if (first) pickSuggestedTag(first);
  }
}

watch(tagQuery, () => {
  if (!tagSuggestOpen.value) return;
  queueTagSearch();
});

function tagPickerContains(node: unknown): boolean {
  const root = tagPickerRef.value;
  let current = node as { parentNode?: unknown } | null;
  while (current) {
    if (current === root) return true;
    current = (current.parentNode || null) as typeof current;
  }
  return false;
}

function onTagPickerPointerDown(event: Event): void {
  const root = tagPickerRef.value;
  if (!root || !event.target || tagPickerContains(event.target)) return;
  closeTagSuggestions();
}

function tagPickerEventRoot(): Element | null {
  if (typeof document === 'undefined') return null;
  return document.body || document.documentElement || null;
}

onMounted(() => {
  tagPickerEventRoot()?.addEventListener('pointerdown', onTagPickerPointerDown);
});

onBeforeUnmount(() => {
  tagPickerEventRoot()?.removeEventListener('pointerdown', onTagPickerPointerDown);
  if (tagSearchTimer) clearTimeout(tagSearchTimer);
});

function listRecordId(row: unknown): string {
  if (!row || typeof row !== 'object') return '';
  const item = row as {
    Id?: unknown;
    type?: unknown;
    kind?: unknown;
    record?: { Id?: unknown };
    payload?: { Id?: unknown };
  };
  if (item.Id != null) return String(item.Id).trim();
  if (item.type === 'record') return String(item.record?.Id || '').trim();
  if (item.kind === 'record') return String(item.payload?.Id || '').trim();
  return String(item.payload?.Id ?? item.record?.Id ?? '').trim();
}

function exposeSelectedItems(): unknown[] {
  const value = expose.selectedItems as unknown;
  if (Array.isArray(value)) return value;
  const inner = (value as { value?: unknown } | null)?.value;
  return Array.isArray(inner) ? inner : [];
}

function keepSelection(ids: string[]): void {
  const keep = new Set(ids);
  const remaining = exposeSelectedItems().filter(row => keep.has(listRecordId(row)));
  const list = listRef.value as { onSelectionChange?: (rows: unknown[]) => void } | null;
  if (!remaining.length) {
    expose.clearSelection();
    return;
  }
  list?.onSelectionChange?.(remaining);
}

function selectedDocumentIds(items: unknown): string[] {
  const rows = Array.isArray(items) && items.length ? items : exposeSelectedItems();
  return rows.map(listRecordId).filter(Boolean);
}

function openDocumentMove(items: unknown): void {
  if (deleted.value || !canMoveDocuments.value) return;
  const ids = selectedDocumentIds(items);
  if (!ids.length) return;
  pendingMoveIds.value = ids;
  documentMoveOpen.value = true;
}

async function submitDocumentMove(folderId: string | null): Promise<void> {
  const ids = pendingMoveIds.value;
  if (!ids.length) return;
  documentMoveBusy.value = true;
  const failed: string[] = [];
  let moved = 0;
  try {
    for (const id of ids) {
      try {
        await store.UpdateById(id, { FolderId: folderId } as any);
        moved += 1;
      } catch {
        failed.push(id);
      }
    }
    if (failed.length) {
      pendingMoveIds.value = failed;
      keepSelection(failed);
      ChoyMessage.error(_t('Move failed'));
    } else {
      documentMoveOpen.value = false;
      pendingMoveIds.value = [];
      expose.clearSelection();
    }
    if (moved > 0) await expose.refresh();
  } finally {
    documentMoveBusy.value = false;
  }
}

</script>

<style scoped>
.document-nav-section {
  display: grid;
  gap: 0.25rem;
}
.document-nav-section__title {
  margin: 0;
  padding: 0 0.5rem;
  color: var(--color-muted-foreground, var(--muted-foreground));
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.document-folder-node {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 0.375rem;
}
.document-folder-node__icon {
  width: 0.875rem;
  height: 0.875rem;
  flex-shrink: 0;
}
.document-folder-node__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.document-tag-picker {
  position: relative;
  padding: 0 0.25rem;
}
.document-tag-picker__shell {
  display: flex;
  min-height: 2rem;
  width: 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  border: 1px solid var(--color-input, var(--input));
  border-radius: 0.375rem;
  background: transparent;
  padding: 0.25rem 0.5rem;
}
.document-tag-picker__input {
  min-width: 4.5rem;
  flex: 1;
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  font-size: 0.875rem;
  outline: none;
}
.document-tag-picker__input::placeholder {
  color: var(--color-muted-foreground, var(--muted-foreground));
}
.document-tag-picker__search {
  position: relative;
}
.document-tag-picker__menu {
  position: absolute;
  z-index: 20;
  inset-inline: 0;
  top: calc(100% + 0.25rem);
  margin: 0;
  max-height: 12rem;
  overflow: auto;
  list-style: none;
  border: 1px solid var(--color-border, var(--border));
  border-radius: 0.375rem;
  background: var(--color-popover, var(--popover));
  padding: 0.25rem;
  box-shadow: 0 4px 12px rgb(0 0 0 / 0.08);
}
.document-tag-chip {
  width: fit-content;
  max-width: 100%;
}
.document-tag-picker__option {
  display: flex;
  width: 100%;
  align-items: center;
  border: 0;
  border-radius: 0.25rem;
  background: transparent;
  padding: 0.375rem 0.5rem;
  color: inherit;
  font-size: 0.875rem;
  text-align: start;
  cursor: pointer;
}
.document-tag-picker__option:hover {
  background-color: color-mix(in oklab, var(--color-muted, var(--muted)) 70%, transparent);
}
.document-tag-picker__empty {
  padding: 0.375rem 0.5rem;
  color: var(--color-muted-foreground, var(--muted-foreground));
  font-size: 0.75rem;
}
.document-tag-chip__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.document-tag-chip__remove {
  display: inline-flex;
  width: 0.875rem;
  height: 0.875rem;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
}
.document-tag-chip__remove:hover {
  opacity: 1;
}
.document-folder-nav :deep(.choy-tree__row) {
  padding-inline-end: 1.375rem !important;
}
.document-folder-nav :deep(.choy-tree__actions) {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0.125rem;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.25rem;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}
.document-folder-nav :deep(.choy-tree__row:hover .choy-tree__actions),
.document-folder-nav :deep(.choy-tree__item:focus-within .choy-tree__actions),
.document-folder-nav :deep(.choy-tree__actions:has([data-state='open'])),
.document-folder-nav :deep(.choy-tree__actions:has(.document-folder-actions-trigger[aria-expanded='true'])) {
  opacity: 1;
  pointer-events: auto;
}
.document-folder-nav :deep(.document-folder-actions-trigger) {
  width: 1.25rem;
  height: 1.25rem;
  border-radius: 0.25rem;
  color: var(--color-muted-foreground, var(--muted-foreground));
  background-color: transparent;
}
.document-folder-nav :deep(.document-folder-actions-trigger:hover),
.document-folder-nav :deep(.document-folder-actions-trigger[data-state='open']),
.document-folder-nav :deep(.document-folder-actions-trigger[aria-expanded='true']) {
  color: var(--color-foreground, var(--foreground));
  background-color: color-mix(in oklab, var(--color-muted, var(--muted)) 85%, transparent);
}
@media (hover: none) {
  .document-folder-nav :deep(.choy-tree__item[aria-selected='true'] .choy-tree__actions) {
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
