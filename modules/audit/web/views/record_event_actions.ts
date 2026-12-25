// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('audit', { scope: 'web/views/RecordEventListView' });

/** Open a RecordEvent row (read-only). */
export const recordEventOpenDetailAction = defineAction('audit.action.record_event_open_detail', {
  title: _lt('Open Record Event'),
  requires: [{ model: 'audit.RecordEvent', method: 'Browse' }],
});
