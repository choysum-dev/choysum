// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Timeline merge lives with the Chatter components; re-export so composables
 * and kit consumers share one implementation (timestamp parsing + ChangeSet fold).
 */
export {
  compareChatterTimelineEntries,
  foldRecordEventChangeSets,
  mergeChatterTimeline,
  parseChatterTimestamp,
} from '@/web/web/components/chatter/mergeChatterTimeline';
