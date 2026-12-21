// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('message', { scope: 'web/views/settings_actions' });

export const appSettingActions = defineModelActions('message.AppSetting', {
  entityTitle: _lt('Parameter'),
});

export const translationTermEditAction = defineAction('message.action.translation_term_edit', {
  title: _lt('Edit Translation Term'),
  requires: [{ model: 'message.TranslationTerm', method: 'UpdateById' }],
});
