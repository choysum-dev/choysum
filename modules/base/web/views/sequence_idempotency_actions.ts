// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/SequenceIdempotencyFormView' });

/** Inspection actions for issued sequence numbers. Create/edit/copy stay off the UI. */
export const sequenceIdempotencyActions = defineModelActions('base.SequenceIdempotency', {
  entityTitle: _lt('Issued Number'),
});
