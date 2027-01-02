// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getResourceDeclarationFromMeta, getRouteActionsFromMeta } from '@/core/web/resource';
import { taskSettingsAppMenu } from '../menu/menus';
import { taskRoutes } from '../route/routes';
import {
  scheduleActions,
  scheduleActivateAction,
  scheduleDeactivateAction,
  scheduleTriggerAction,
} from '../views/schedule_actions';
import { jobActions, jobCancelAction } from '../views/job_actions';
import { dataTransferJobOpenDetailAction } from '../views/data_transfer_job_actions';

const scheduleRouteActions = [
  'task.action.schedule_create',
  'task.action.schedule_edit',
  'task.action.schedule_delete',
  'task.action.schedule_restore',
  'task.action.schedule_trigger',
  'task.action.schedule_activate',
  'task.action.schedule_deactivate',
];

const jobRouteActions = [
  'task.action.job_create',
  'task.action.job_edit',
  'task.action.job_delete',
  'task.action.job_restore',
  'task.action.job_cancel',
];

test('task resource wiring: Settings menu lists catalogs then ledgers for auth.admin', () => {
  const settingsDecl = getResourceDeclarationFromMeta(taskSettingsAppMenu.meta as any);
  expect(settingsDecl && settingsDecl.kind === 'menu' ? settingsDecl.parentMenu : undefined).toBe(
    'web.menu.settings',
  );
  expect(getResourceDeclarationFromMeta(taskSettingsAppMenu.meta as any)?.defaultRoles).toEqual(['auth.admin']);
  const paths = (taskSettingsAppMenu.children || []).map(child => child.path);
  expect(paths).toEqual([
    '/web/app-settings/task',
    '/web/terminology/task',
    '/web/property-definitions/task',
    '/web/field-defaults/task',
    '/task/schedules',
    '/task/jobs',
    '/task/data-transfer-jobs',
  ]);
  const sequences = (taskSettingsAppMenu.children || []).map(child =>
    getResourceDeclarationFromMeta(child.meta as any)?.sequence,
  );
  expect(sequences).toEqual([10, 20, 40, 50, 60, 70, 80]);
  expect(getResourceDeclarationFromMeta(taskSettingsAppMenu.meta as any)?.sequence).toBe(32);
});

test('task resource wiring: schedule routes declare CRUD plus trigger and activate', () => {
  const byName = Object.fromEntries(taskRoutes.map(route => [String(route.name), route]));
  expect(byName.ScheduleList?.path).toBe('task/schedules');
  expect(byName.ScheduleCreate?.path).toBe('task/schedules/new');
  expect(byName.ScheduleDetail?.path).toBe('task/schedules/:id');
  expect(getRouteActionsFromMeta(byName.ScheduleList?.meta as any)).toEqual(scheduleRouteActions);
  expect((byName.ScheduleList?.meta as any)?.defaultGroups).toEqual(['IsActive']);
  expect(scheduleActions.copy).toBeUndefined();
  expect(scheduleActions.restore).toBe('task.action.schedule_restore');
  expect(scheduleTriggerAction).toBe('task.action.schedule_trigger');
  expect(scheduleActivateAction).toBe('task.action.schedule_activate');
  expect(scheduleDeactivateAction).toBe('task.action.schedule_deactivate');
});

test('task resource wiring: job routes declare CRUD plus cancel', () => {
  const byName = Object.fromEntries(taskRoutes.map(route => [String(route.name), route]));
  expect(byName.JobList?.path).toBe('task/jobs');
  expect(byName.JobCreate?.path).toBe('task/jobs/new');
  expect(byName.JobDetail?.path).toBe('task/jobs/:id');
  expect(getRouteActionsFromMeta(byName.JobList?.meta as any)).toEqual(jobRouteActions);
  expect((byName.JobList?.meta as any)?.defaultGroups).toEqual(['Status']);
  expect(jobActions.copy).toBeUndefined();
  expect(jobActions.restore).toBe('task.action.job_restore');
  expect(jobCancelAction).toBe('task.action.job_cancel');
});

test('task resource wiring: data transfer jobs are read-only admin browsers', () => {
  const byName = Object.fromEntries(taskRoutes.map(route => [String(route.name), route]));
  expect(byName.DataTransferJobList?.path).toBe('task/data-transfer-jobs');
  expect(byName.DataTransferJobDetail?.path).toBe('task/data-transfer-jobs/:id');
  expect(byName.DataTransferJobCreate).toBeUndefined();
  expect(getRouteActionsFromMeta(byName.DataTransferJobList?.meta as any)).toEqual([
    'task.action.data_transfer_job_open_detail',
  ]);
  expect(dataTransferJobOpenDetailAction).toBe('task.action.data_transfer_job_open_detail');
});

test('task resource wiring: platform catalog routes are auth.admin', () => {
  const byName = Object.fromEntries(taskRoutes.map(route => [String(route.name), route]));
  expect(byName.AppSettingList_task?.path).toBe('web/app-settings/task');
  expect(byName.TranslationTermList_task?.path).toBe('web/terminology/task');
  expect(byName.PropertyDefinitionList_task?.path).toBe('web/property-definitions/task');
  expect(byName.FieldDefaultList_task?.path).toBe('web/field-defaults/task');
  expect(getResourceDeclarationFromMeta(byName.AppSettingList_task?.meta as any)?.defaultRoles).toEqual([
    'auth.admin',
  ]);
});
