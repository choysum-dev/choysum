// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('task', { scope: 'web/views/job_actions' });

/** Standard CRUD action ids for task.Job; copy is excluded because payloads may hold secrets. */
export const jobActions = defineModelActions('task.Job', {
  entityTitle: _lt('Job'),
  exclude: ['copy'],
});

/** Cancel a queued or dispatching job. */
export const jobCancelAction = defineAction('task.action.job_cancel', {
  title: _lt('Cancel Job'),
  requires: [{ model: 'task.Job', method: 'CancelJob' }],
});
