// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  appSettingFormComponent,
  appSettingListComponent,
  appSettingRoutes,
} from './appSettingRoutes';

test('appSettingListComponent is exported for domain list routes', () => {
  expect(typeof appSettingListComponent).toBe('function');
  expect(typeof appSettingFormComponent).toBe('function');
});

test('appSettingRoutes host web list plus web create/detail; no core', () => {
  const names = appSettingRoutes.map(r => String(r.name));
  expect(names).toEqual(['AppSettingList_web', 'AppSettingCreate_web', 'AppSettingDetail_web']);

  const webList = appSettingRoutes.find(r => r.name === 'AppSettingList_web') as any;
  expect(webList.path).toBe('web/app-settings/web');
  expect(webList.meta?.appSettingApplication).toBe('web');
  expect(webList.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(webList.component).toBe(appSettingListComponent);

  const create = appSettingRoutes.find(r => r.name === 'AppSettingCreate_web') as any;
  expect(create.path).toBe('web/app-settings/web/new');
  expect(create.meta?.model).toBe('web.AppSetting');

  const detail = appSettingRoutes.find(r => r.name === 'AppSettingDetail_web') as any;
  expect(detail.path).toBe('web/app-settings/web/:id');
  expect(detail.meta?.model).toBe('web.AppSetting');

  expect(names.some(n => n.includes('core'))).toBe(false);
});
