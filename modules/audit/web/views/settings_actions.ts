// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('audit', { scope: 'web/views/settings_actions' });

export const propertyDefinitionActions = defineModelActions('audit.PropertyDefinition', {
  entityTitle: _lt('Property Definition'),
});

export const fieldDefaultActions = defineModelActions('audit.FieldDefault', {
  entityTitle: _lt('Field Default'),
});

export const appSettingActions = defineModelActions('audit.AppSetting', {
  entityTitle: _lt('Parameter'),
});

export const translationTermEditAction = defineAction('audit.action.translation_term_edit', {
  title: _lt('Edit Translation Term'),
  requires: [{ model: 'audit.TranslationTerm', method: 'UpdateById' }],
});
