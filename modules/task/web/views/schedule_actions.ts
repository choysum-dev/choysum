// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAction, defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('task', { scope: 'web/views/schedule_actions' });

/** Standard CRUD action ids for task.Schedule; copy is excluded because payload templates may hold secrets. */
export const scheduleActions = defineModelActions('task.Schedule', {
  entityTitle: _lt('Schedule'),
  exclude: ['copy'],
});

/** Immediate TriggerSchedule command. */
export const scheduleTriggerAction = defineAction('task.action.schedule_trigger', {
  title: _lt('Trigger Schedule'),
  requires: [{ model: 'task.Schedule', method: 'TriggerSchedule' }],
});

export const scheduleActivateAction = defineAction('task.action.schedule_activate', {
  title: _lt('Activate'),
  requires: [{ model: 'task.Schedule', method: 'Activate' }],
});

export const scheduleDeactivateAction = defineAction('task.action.schedule_deactivate', {
  title: _lt('Deactivate'),
  requires: [{ model: 'task.Schedule', method: 'Deactivate' }],
});
