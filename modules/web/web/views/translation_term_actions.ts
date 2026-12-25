// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt: coreLt } = createTranslate('core', { scope: 'web/views/translation_term_actions' });
const { _lt: webLt } = createTranslate('web', { scope: 'web/views/translation_term_actions' });

export const coreTranslationTermEditAction = defineAction('core.action.translation_term_edit', {
  title: coreLt('Edit Translation Term'),
  requires: [{ model: 'core.TranslationTerm', method: 'UpdateById' }],
});

export const webTranslationTermEditAction = defineAction('web.action.translation_term_edit', {
  title: webLt('Edit Translation Term'),
  requires: [{ model: 'web.TranslationTerm', method: 'UpdateById' }],
});
