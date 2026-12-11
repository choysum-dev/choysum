<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    v-if="commentsVisible"
    class="choy-comments"
    :class="
      surface === 'canvas'
        ? 'px-[var(--choy-view-sheet-pad)] pb-[var(--choy-view-sheet-pad)]'
        : undefined
    "
    data-anchor="choy.comments"
    data-region="comments"
    :data-surface="surface"
  >
    <ChoyCard v-if="surface === 'card'">
      <template #header>
        <div class="flex w-full items-center justify-between gap-3 font-semibold">
          <span>{{ resolvedTitle }}</span>
          <ChoyCommentsFollowerBar
            :following="resolvedFollowing"
            :follower-count="resolvedFollowerCount"
            :loading="resolvedFollowersLoading"
            :disabled="disabled"
            :can-toggle="canToggleFollow"
            @follow="onFollow"
            @unfollow="onUnfollow"
          />
        </div>
      </template>

      <!-- Ascending timeline: composer after the feed, next to the newest entries. -->
      <ChoyCommentsTimeline
        :entries="resolvedEntries"
        :loading="resolvedLoading"
        :loading-more="resolvedLoadingMore"
        :has-more-older="resolvedHasMoreOlder"
        :load-more-error="resolvedLoadMoreError"
        :error="resolvedError"
        :resolve-author-label="resolveAuthorLabel"
        :resolve-author-avatar="resolveAuthorAvatar"
        :resolve-field-label="resolveFieldLabel"
        :record-event-labels="recordEventLabels"
        :loading-label="_t('Loading comments...')"
        :loading-more-label="_t('Loading...')"
        :load-more-label="_t('Load earlier comments')"
        :empty-label="_t('No comments yet')"
        @load-more="onLoadMoreOlder"
      />

      <ChoyCommentComposer
        v-if="composerVisible"
        ref="composerRef"
        class="mt-3"
        :disabled="disabled"
        :posting="resolvedPosting"
        :error="resolvedPostError"
        @post="onPost"
      />
    </ChoyCard>

    <div
      v-else
      class="flex flex-col gap-2 border-t border-border/70 pt-3"
      data-anchor="choy.comments.canvas"
    >
      <div
        class="sticky top-0 z-[1] -mx-1 flex w-full items-center justify-between gap-2 bg-background/95 px-1 py-1 backdrop-blur-sm"
        data-anchor="choy.comments.canvas-header"
      >
        <span class="text-sm font-semibold tracking-tight text-foreground">{{ resolvedTitle }}</span>
        <ChoyCommentsFollowerBar
          :following="resolvedFollowing"
          :follower-count="resolvedFollowerCount"
          :loading="resolvedFollowersLoading"
          :disabled="disabled"
          :can-toggle="canToggleFollow"
          @follow="onFollow"
          @unfollow="onUnfollow"
        />
      </div>

      <!-- Ascending timeline: composer after the feed, next to the newest entries. -->
      <ChoyCommentsTimeline
        :entries="resolvedEntries"
        :loading="resolvedLoading"
        :loading-more="resolvedLoadingMore"
        :has-more-older="resolvedHasMoreOlder"
        :load-more-error="resolvedLoadMoreError"
        :error="resolvedError"
        :resolve-author-label="resolveAuthorLabel"
        :resolve-author-avatar="resolveAuthorAvatar"
        :resolve-field-label="resolveFieldLabel"
        :record-event-labels="recordEventLabels"
        :loading-label="_t('Loading comments...')"
        :loading-more-label="_t('Loading...')"
        :load-more-label="_t('Load earlier comments')"
        :empty-label="_t('No comments yet')"
        @load-more="onLoadMoreOlder"
      />

      <div
        v-if="composerVisible"
        class="sticky bottom-0 z-[1] -mx-1 bg-background/95 px-1 py-1 backdrop-blur-sm"
        data-anchor="choy.comments.canvas-composer"
      >
        <ChoyCommentComposer
          ref="composerRef"
          :disabled="disabled"
          :posting="resolvedPosting"
          :error="resolvedPostError"
          @post="onPost"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  GetFollowerStoreKey,
  GetMessageStoreKey,
  getFollowerStore,
  getMessageStore,
} from '@/web/web/composables/comments/commentsStores';
import { useInjectedCommentsTimeline } from '@/web/web/composables/comments/useCommentsTimeline';
import { useInjectedCommentsThreadTips } from '@/web/web/composables/comments/useCommentsThreadTips';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { createTranslate } from '@/web/web/i18n';
import ChoyCard from '../layout/ChoyCard.vue';
import type { CommentsTimelineEntry } from './commentsTypes';
import { resolveCommentsAvatarDisplaySrc } from './commentsAvatarSrc';
import { resolveChoyCommentsAuthorLabel } from './commentsHelpers';
import { createCommentsModelStore } from './commentsModelStore';
import { resolveTrackedFieldLabel } from './trackedDisplayOpts';
import ChoyCommentComposer from './ChoyCommentComposer.vue';
import ChoyCommentsFollowerBar from './ChoyCommentsFollowerBar.vue';
import ChoyCommentsTimeline from './ChoyCommentsTimeline.vue';

const { _t } = createTranslate('web', { scope: 'web/components/comments/ChoyComments' });
const caps = useReactiveCollaborationCaps();

/**
 * Comments shell. Chrome mode: timeline / composer / followers via props + emits.
 * Store mode (`bindStore`): loads timeline, posts, and follow state from message stores.
 */
const props = withDefaults(
  defineProps<{
    model: string;
    resId?: string;
    disabled?: boolean;
    showComposer?: boolean;
    /** When true, bind message/follower stores (product forms). */
    bindStore?: boolean;
    entries?: CommentsTimelineEntry[];
    loading?: boolean;
    loadingMore?: boolean;
    hasMoreOlder?: boolean;
    loadMoreError?: string | null;
    error?: string | null;
    following?: boolean;
    followerCount?: number;
    followersLoading?: boolean;
    posting?: boolean;
    postError?: string | null;
    currentUserId?: string | null;
    currentUserName?: string | null;
    title?: string;
    /**
     * Visual surface. `canvas` (default) sits on the shell under the sheet
     * (Form #footer). `card` wraps content in ChoyCard for standalone hosts.
     */
    surface?: 'canvas' | 'card';
  }>(),
  {
    resId: '',
    disabled: false,
    showComposer: true,
    bindStore: false,
    entries: () => [],
    loading: false,
    loadingMore: false,
    hasMoreOlder: false,
    loadMoreError: null,
    error: null,
    following: false,
    followerCount: 0,
    followersLoading: false,
    posting: false,
    postError: null,
    currentUserId: null,
    currentUserName: null,
    title: undefined,
    surface: 'canvas',
  },
);

const resolvedTitle = computed(() => props.title?.trim() || _t('Comments'));
/** Chrome mode stays available without message; store mode requires caps.message. */
const commentsVisible = computed(() => !props.bindStore || caps.value.message);
const storeBound = computed(() => props.bindStore && caps.value.message);

const emit = defineEmits<{
  post: [body: string];
  follow: [];
  unfollow: [];
  loadMore: [];
}>();

const composerRef = ref<{ clear: () => void } | null>(null);
const postingResId = ref<string | null>(null);
const postingModel = ref<string | null>(null);

const authStore = useAuthStore();
// inject() must stay unconditional; createStore only when store-bound.
const messageStoreOverride = inject(GetMessageStoreKey, null);
const followerStoreOverride = inject(GetFollowerStoreKey, null);
let messageStoreCache: ReturnType<typeof getMessageStore> | null = null;
let followerStoreCache: ReturnType<typeof getFollowerStore> | null = null;
function resolveMessageStore() {
  if (!storeBound.value) return null;
  if (!messageStoreCache) messageStoreCache = (messageStoreOverride ?? getMessageStore)();
  return messageStoreCache;
}
function resolveFollowerStore() {
  if (!storeBound.value) return null;
  if (!followerStoreCache) followerStoreCache = (followerStoreOverride ?? getFollowerStore)();
  return followerStoreCache;
}

/** Empty model/resId when chrome-only so store timeline stays idle. */
const boundModel = computed(() => (storeBound.value ? String(props.model || '') : ''));
const boundResId = computed(() => (storeBound.value ? props.resId : undefined));

const {
  entries: storeEntries,
  loading: storeLoading,
  loadingMore: storeLoadingMore,
  hasMoreOlder: storeHasMoreOlder,
  error: storeError,
  loadMoreError: storeLoadMoreError,
  refreshUnlessKnown,
  loadMoreOlder,
  upsertMessageEntry,
} = useInjectedCommentsTimeline(boundModel, boundResId);

function onLoadMoreOlder(): void {
  if (!storeBound.value) {
    emit('loadMore');
    return;
  }
  void loadMoreOlder();
}

/** Tip path: skip Search when tip entity id is already on the timeline (local Post). */
async function onThreadTip(tip?: { messageId?: string } | null): Promise<void> {
  await refreshUnlessKnown(tip?.messageId);
}

useInjectedCommentsThreadTips(boundModel, boundResId, onThreadTip);

const storeFollowing = ref(false);
const storeFollowerCount = ref(0);
const storeFollowersLoading = ref(false);
const storePosting = ref(false);
const storePostError = ref<string | null>(null);
let followersGeneration = 0;

const currentUserIdResolved = computed(() => {
  if (props.currentUserId != null && String(props.currentUserId).trim() !== '') {
    return String(props.currentUserId).trim();
  }
  if (!props.bindStore) return '';
  return String((authStore.currentUser as { Id?: string } | null)?.Id || '').trim();
});

const currentUserNameResolved = computed(() => {
  if (props.currentUserName != null && String(props.currentUserName).trim() !== '') {
    return String(props.currentUserName).trim();
  }
  if (!props.bindStore) return '';
  const user = authStore.currentUser as {
    FullName?: string;
    DisplayName?: string;
    Name?: string;
    Username?: string;
  } | null;
  return (
    String(user?.FullName || '').trim() ||
    String(user?.DisplayName || '').trim() ||
    String(user?.Name || '').trim() ||
    String(user?.Username || '').trim()
  );
});

function isPostingContextCurrent(targetModel: string, targetResId: string): boolean {
  return (
    postingModel.value === targetModel &&
    postingResId.value === targetResId &&
    String(props.model || '') === targetModel &&
    String(props.resId || '') === targetResId
  );
}

async function refreshFollowers(): Promise<void> {
  const followerStore = resolveFollowerStore();
  if (!followerStore) return;
  const generation = ++followersGeneration;
  const threadModel = String(props.model || '').trim();
  const threadResId = String(props.resId || '').trim();
  const userId = currentUserIdResolved.value;
  if (!threadModel || !threadResId) {
    if (generation !== followersGeneration) return;
    storeFollowing.value = false;
    storeFollowerCount.value = 0;
    storeFollowersLoading.value = false;
    return;
  }
  storeFollowersLoading.value = true;
  try {
    const rows = await followerStore.SearchByRecord(threadModel, threadResId, ['UserId']);
    if (generation !== followersGeneration) return;
    storeFollowerCount.value = rows.length;
    storeFollowing.value = rows.some(
      (row) => String(row?.UserId || '').trim() === userId,
    );
  } catch {
    if (generation !== followersGeneration) return;
    // Defined failure state: clear follow snapshot so the bar does not keep stale data.
    storeFollowing.value = false;
    storeFollowerCount.value = 0;
  } finally {
    if (generation === followersGeneration) {
      storeFollowersLoading.value = false;
    }
  }
}

watch(
  () =>
    [props.bindStore, props.model, props.resId, currentUserIdResolved.value, storeBound.value] as const,
  (next, prev) => {
    const becameBound = next[4] === true && prev?.[4] !== true;
    const leftBound = next[4] === false && prev?.[4] === true;
    if (leftBound) {
      followersGeneration += 1;
      storeFollowing.value = false;
      storeFollowerCount.value = 0;
      storeFollowersLoading.value = false;
      return;
    }
    if (becameBound || next[4] === true) {
      void refreshFollowers();
    }
  },
  { immediate: true },
);

watch(
  () => [props.model, props.resId] as const,
  () => {
    // Invalidate in-flight post so switching model/resId (incl. A→B→A) cannot
    // let a stale completion clear a draft typed for the new context.
    postingModel.value = null;
    postingResId.value = null;
    storePostError.value = null;
    composerRef.value?.clear();
  },
);

const resolvedEntries = computed(() =>
  props.bindStore ? storeEntries.value : (props.entries ?? []),
);
const resolvedLoading = computed(() =>
  props.bindStore ? storeLoading.value : !!props.loading,
);
const resolvedLoadingMore = computed(() =>
  props.bindStore ? storeLoadingMore.value : !!props.loadingMore,
);
const resolvedHasMoreOlder = computed(() =>
  props.bindStore ? storeHasMoreOlder.value : !!props.hasMoreOlder,
);
const resolvedLoadMoreError = computed(() =>
  props.bindStore ? storeLoadMoreError.value : (props.loadMoreError ?? null),
);
const resolvedError = computed(() =>
  props.bindStore ? storeError.value : (props.error ?? null),
);
const resolvedFollowing = computed(() =>
  props.bindStore ? storeFollowing.value : !!props.following,
);
const resolvedFollowerCount = computed(() =>
  props.bindStore ? storeFollowerCount.value : (props.followerCount ?? 0),
);
const resolvedFollowersLoading = computed(() =>
  props.bindStore ? storeFollowersLoading.value : !!props.followersLoading,
);
const resolvedPosting = computed(() =>
  props.bindStore ? storePosting.value : !!props.posting,
);
const resolvedPostError = computed(() =>
  props.bindStore ? storePostError.value : (props.postError ?? null),
);

const composerVisible = computed(
  () => props.showComposer && !!String(props.resId || '').trim() && !props.disabled,
);

const canToggleFollow = computed(
  () =>
    !!currentUserIdResolved.value &&
    !!String(props.model || '').trim() &&
    !!String(props.resId || '').trim(),
);

const authorLabels = ref<Map<string, string>>(new Map());
const authorAvatars = ref<Map<string, string>>(new Map());
let authorLabelsGeneration = 0;
/** Bumped after FieldsGet so tracked field labels re-resolve with overlays. */
const fieldLabelEpoch = ref(0);
let fieldLabelGeneration = 0;

const recordEventLabels = computed(() => ({
  created: _t('Record created'),
  unlinked: _t('Record removed'),
  changed: (field: string, oldValue: string, newValue: string) =>
    _t('%s changed from %s to %s', field, oldValue, newValue),
  action: (name: string) => _t('Action: %s', name),
  fieldFallback: _t('Field'),
  justNow: _t('just now'),
  minutesAgo: (n: number) => _t('%s minutes ago', n),
  showMoreFields: (n: number) => _t('Show %s more fields', n),
  showFewerFields: _t('Show fewer fields'),
}));

function resolveAuthorLabel(userId: string | null | undefined): string {
  return resolveChoyCommentsAuthorLabel(userId, {
    currentUserId: currentUserIdResolved.value || null,
    currentUserName: currentUserNameResolved.value || null,
    userLabels: authorLabels.value,
    systemLabel: _t('System'),
  });
}

function resolveAuthorAvatar(userId: string | null | undefined): string {
  const id = String(userId || '').trim();
  if (!id) return '';
  return authorAvatars.value.get(id) || '';
}

function resolveFieldLabel(fieldName: string): string {
  void fieldLabelEpoch.value;
  return resolveTrackedFieldLabel(String(props.model || ''), fieldName);
}

function collectTrackedFieldNames(entries: CommentsTimelineEntry[]): string[] {
  const names = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'recordEvent') continue;
    if (entry.changes?.length) {
      for (const change of entry.changes) {
        const name = String(change.fieldName || '').trim();
        if (name) names.add(name);
      }
      continue;
    }
    const name = String(entry.fieldName || '').trim();
    if (name) names.add(name);
  }
  return [...names];
}

async function refreshTrackedFieldLabels(entries: CommentsTimelineEntry[]): Promise<void> {
  const model = String(props.model || '').trim();
  const names = collectTrackedFieldNames(entries);
  if (!model || names.length === 0) return;
  const generation = ++fieldLabelGeneration;
  let store: ReturnType<typeof createCommentsModelStore> | null = null;
  try {
    store = createCommentsModelStore(model);
  } catch {
    return;
  }
  try {
    await store.ensureFieldsGet?.(names);
    if (generation !== fieldLabelGeneration) return;
    fieldLabelEpoch.value += 1;
  } catch {
    // Keep msgid / stringText labels when FieldsGet fails.
  }
}

async function refreshAuthorLabels(entries: CommentsTimelineEntry[]): Promise<void> {
  const generation = ++authorLabelsGeneration;
  const ids = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === 'message' && entry.authorUid) ids.add(entry.authorUid);
    if (entry.kind === 'recordEvent' && entry.actorId) ids.add(entry.actorId);
  }
  const missingLabels = [...ids].filter(id => !authorLabels.value.has(id));
  const missingAvatars = [...ids].filter(id => !authorAvatars.value.has(id));
  if (missingLabels.length === 0 && missingAvatars.length === 0) return;
  let userStore: ReturnType<typeof createCommentsModelStore> | null = null;
  try {
    userStore = createCommentsModelStore('auth.User');
  } catch {
    return;
  }
  const browseIds = [...new Set([...missingLabels, ...missingAvatars])];
  try {
    const rows = await userStore.BrowseMany(browseIds, [
      'Id',
      'DisplayName',
      'FullName',
      'Username',
      'Avatar',
    ] as any);
    if (generation !== authorLabelsGeneration) return;
    const nextLabels = new Map(authorLabels.value);
    const nextAvatars = new Map(authorAvatars.value);
    const avatarJobs: Promise<void>[] = [];
    for (const row of rows || []) {
      const id = String((row as { Id?: unknown })?.Id ?? '').trim();
      if (!id) continue;
      if (!nextLabels.has(id)) {
        const label =
          String((row as { DisplayName?: unknown })?.DisplayName ?? '').trim() ||
          String((row as { FullName?: unknown })?.FullName ?? '').trim() ||
          String((row as { Username?: unknown })?.Username ?? '').trim() ||
          id;
        nextLabels.set(id, label);
      }
      if (nextAvatars.has(id)) continue;
      const avatar = (row as { Avatar?: unknown })?.Avatar;
      avatarJobs.push(
        resolveCommentsAvatarDisplaySrc(avatar)
          .then(src => {
            nextAvatars.set(id, src || '');
          })
          .catch(() => {
            nextAvatars.set(id, '');
          }),
      );
    }
    await Promise.all(avatarJobs);
    if (generation !== authorLabelsGeneration) return;
    authorLabels.value = nextLabels;
    authorAvatars.value = nextAvatars;
  } catch {
    // Keep raw uids when user Browse fails.
  }
}

async function seedCurrentUserAvatar(force = false): Promise<void> {
  const id = currentUserIdResolved.value;
  if (!id) return;
  if (force) {
    const cleared = new Map(authorAvatars.value);
    cleared.delete(id);
    authorAvatars.value = cleared;
  } else if (authorAvatars.value.has(id)) {
    return;
  }
  const avatar = (authStore.currentUser as { Avatar?: unknown } | null)?.Avatar;
  try {
    const src = await resolveCommentsAvatarDisplaySrc(avatar);
    if (!force && authorAvatars.value.has(id)) return;
    const next = new Map(authorAvatars.value);
    next.set(id, src || '');
    authorAvatars.value = next;
  } catch {
    if (!force && authorAvatars.value.has(id)) return;
    const next = new Map(authorAvatars.value);
    next.set(id, '');
    authorAvatars.value = next;
  }
}

watch(
  resolvedEntries,
  entries => {
    void refreshAuthorLabels(entries);
    void refreshTrackedFieldLabels(entries);
  },
  { immediate: true },
);

watch(
  () => [storeBound.value, storeLoading.value, storeFollowing.value, props.model, props.resId, storeEntries.value] as const,
  async ([bound, loading, following]) => {
    if (!bound || loading || !following) return;
    const model = String(props.model || '').trim();
    const resId = String(props.resId || '').trim();
    if (!model || !resId) return;
    let latestId = '';
    let latestAt = -1;
    for (const entry of storeEntries.value) {
      if (entry.kind !== 'message') continue;
      const id = String(entry.id || '').trim();
      if (!id) continue;
      if (entry.at >= latestAt) {
        latestAt = entry.at;
        latestId = id;
      }
    }
    if (!latestId) return;
    const store = resolveFollowerStore();
    if (!store || typeof store.MarkSeen !== 'function') return;
    try {
      await store.MarkSeen({ Model: model, ResId: resId, MessageId: latestId });
    } catch {
      // Seen cursor is best-effort; the timeline stays usable if the mark fails.
    }
  },
);

watch(
  () => [
    currentUserIdResolved.value,
    (authStore.currentUser as { Avatar?: unknown } | null)?.Avatar,
  ],
  (_next, prev) => {
    const avatarChanged =
      prev != null && !Object.is(_next?.[1], (prev as unknown[])?.[1]);
    void seedCurrentUserAvatar(avatarChanged);
  },
  { immediate: true, deep: true },
);

async function onPost(body: string): Promise<void> {
  if (props.bindStore) {
    const messageStore = resolveMessageStore();
    if (!messageStore) return;
    const text = body.trim();
    if (!text || storePosting.value || props.disabled) return;
    const targetModel = String(props.model || '');
    const targetResId = String(props.resId || '');
    storePosting.value = true;
    storePostError.value = null;
    postingModel.value = targetModel;
    postingResId.value = targetResId;
    try {
      const created = await messageStore.Post({
        Model: targetModel,
        ResId: targetResId,
        Body: text,
      });
      // Local write: upsert from Post return; tip echo skips via refreshUnlessKnown.
      if (isPostingContextCurrent(targetModel, targetResId)) {
        composerRef.value?.clear();
        upsertMessageEntry(created);
      }
    } catch (err) {
      if (isPostingContextCurrent(targetModel, targetResId)) {
        storePostError.value =
          err instanceof Error && err.message.trim() ? err.message : 'Failed to post comment';
      }
    } finally {
      if (isPostingContextCurrent(targetModel, targetResId)) {
        storePosting.value = false;
      } else if (postingModel.value === null && postingResId.value === null) {
        // Context switched mid-flight; drop the orphan posting flag.
        storePosting.value = false;
      }
    }
    return;
  }
  emit('post', body);
}

async function onFollow(): Promise<void> {
  if (props.bindStore) {
    const followerStore = resolveFollowerStore();
    if (!followerStore || !canToggleFollow.value || storeFollowersLoading.value || props.disabled) return;
    storeFollowersLoading.value = true;
    try {
      await followerStore.Follow({ Model: props.model, ResId: String(props.resId || '') });
      await refreshFollowers();
    } catch {
      // Leave prior follow snapshot; loading cleared below.
    } finally {
      storeFollowersLoading.value = false;
    }
    return;
  }
  emit('follow');
}

async function onUnfollow(): Promise<void> {
  if (props.bindStore) {
    const followerStore = resolveFollowerStore();
    if (!followerStore || !canToggleFollow.value || storeFollowersLoading.value || props.disabled) return;
    storeFollowersLoading.value = true;
    try {
      await followerStore.Unfollow({ Model: props.model, ResId: String(props.resId || '') });
      await refreshFollowers();
    } catch {
      // Leave prior follow snapshot; loading cleared below.
    } finally {
      storeFollowersLoading.value = false;
    }
    return;
  }
  emit('unfollow');
}

watch(
  () => props.posting,
  (next, prev) => {
    if (props.bindStore) return;
    if (next === true) {
      postingModel.value = String(props.model || '');
      postingResId.value = String(props.resId || '');
      return;
    }
    // Clear only when the finished post still belongs to the current context.
    if (
      prev === true &&
      next === false &&
      postingModel.value === String(props.model || '') &&
      postingResId.value === String(props.resId || '')
    ) {
      // Hosts may flip posting false before assigning postError in the same
      // tick (sync flush sees posting first). Re-check on the next microtask.
      void Promise.resolve().then(() => {
        if (
          !props.posting &&
          !props.postError &&
          postingModel.value === String(props.model || '') &&
          postingResId.value === String(props.resId || '')
        ) {
          composerRef.value?.clear();
        }
      });
    }
  },
  // Sync flush: a host that sets posting true→false within one tick would
  // otherwise coalesce to "no change" and never clear the draft.
  // Immediate: capture posting context when mounting mid-flight.
  { flush: 'sync', immediate: true },
);

/** Clears the composer draft after a confirmed successful post (host-driven). */
function clear(): void {
  composerRef.value?.clear();
}

defineExpose({ clear });
</script>
