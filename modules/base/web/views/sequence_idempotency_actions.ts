// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/SequenceIdempotencyFormView' });

/** Read-only inspection surface: issued numbers are written by Sequence.Next and expired by the worker. */
export const sequenceIdempotencyActions = defineModelActions('base.SequenceIdempotency', {
  entityTitle: _lt('Issued Number'),
  exclude: ['create', 'edit', 'copy', 'delete', 'restore'],
});
