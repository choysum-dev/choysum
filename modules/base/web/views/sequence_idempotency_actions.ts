// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/SequenceIdempotencyFormView' });

/** Standard CRUD action ids for base.SequenceIdempotency list/form views. */
export const sequenceIdempotencyActions = defineModelActions('base.SequenceIdempotency', {
  entityTitle: _lt('Sequence Idempotency Record'),
});
