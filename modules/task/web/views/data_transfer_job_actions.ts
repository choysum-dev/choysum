// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('task', { scope: 'web/views/data_transfer_job_actions' });

/** Open a DataTransferJob row (read-only). */
export const dataTransferJobOpenDetailAction = defineAction('task.action.data_transfer_job_open_detail', {
  title: _lt('Open Data Transfer Job'),
  requires: [{ model: 'task.DataTransferJob', method: 'Browse' }],
});
