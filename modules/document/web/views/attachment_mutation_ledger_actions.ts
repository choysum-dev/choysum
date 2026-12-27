// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('document', { scope: 'web/views/attachment_mutation_ledger_actions' });

/** Open an AttachmentMutationLedger row (read-only). */
export const attachmentMutationLedgerOpenDetailAction = defineAction(
  'document.action.attachment_mutation_ledger_open_detail',
  {
    title: _lt('Open Mutation Ledger'),
    requires: [{ model: 'document.AttachmentMutationLedger', method: 'Browse' }],
  },
);
