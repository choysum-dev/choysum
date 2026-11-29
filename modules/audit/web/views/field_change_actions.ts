// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('audit', { scope: 'web/views/FieldChangeListView' });

/** Open a FieldChange row (read-only). */
export const fieldChangeOpenDetailAction = defineAction('audit.action.field_change_open_detail', {
  title: _lt('Open Field Change'),
  requires: [{ model: 'audit.FieldChange' }],
});
