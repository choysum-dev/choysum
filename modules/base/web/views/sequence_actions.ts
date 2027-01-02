// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/SequenceFormView' });

/** Standard CRUD action ids for base.Sequence list/form views. */
export const sequenceActions = defineModelActions('base.Sequence', {
  entityTitle: _lt('Sequence'),
});

export const sequenceActivateAction = defineAction('base.action.sequence_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'base.Sequence', method: 'Activate' }],
});

export const sequenceDeactivateAction = defineAction('base.action.sequence_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'base.Sequence', method: 'Deactivate' }],
});
