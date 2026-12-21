// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('meta', { scope: 'web/views/settings_actions' });

export const propertyDefinitionActions = defineModelActions('meta.PropertyDefinition', {
  entityTitle: _lt('Property Definition'),
});

export const fieldDefaultActions = defineModelActions('meta.FieldDefault', {
  entityTitle: _lt('Field Default'),
});

export const appSettingActions = defineModelActions('meta.AppSetting', {
  entityTitle: _lt('Parameter'),
});

export const translationTermEditAction = defineAction('meta.action.translation_term_edit', {
  title: _lt('Edit Translation Term'),
  requires: [{ model: 'meta.TranslationTerm', method: 'UpdateById' }],
});
