// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('web', { scope: 'web/views/PropertyDefinitionFormView' });

/**
 * CRUD action ids for the web PropertyDefinition settings UI.
 * Other applications declare their own defineModelActions in that application.
 */
export const propertyDefinitionActions = defineModelActions('web.PropertyDefinition', {
  entityTitle: _lt('Property Definition'),
});
