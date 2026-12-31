// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/LanguageFormView' });

/** Standard CRUD action ids for base.Language list/form views. */
export const languageActions = defineModelActions('base.Language', {
  entityTitle: _lt('Language'),
});

export const languageActivateAction = defineAction('base.action.language_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'base.Language', method: 'Activate' }],
});

export const languageDeactivateAction = defineAction('base.action.language_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'base.Language', method: 'Deactivate' }],
});

export const languageReloadTerminologyAction = defineAction('base.action.language_reload_terminology', {
  title: _lt('Update translations'),
  requires: [{ model: 'base.Language', method: 'ReloadTerminology' }],
});
