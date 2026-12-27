// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ChoysumWebApp } from '@/core/web/application';
import { documentMenus, documentSettingsAppMenu } from './menus';

export function setupAppMenu(app: ChoysumWebApp) {
  for (const item of documentMenus) {
    app.menu.addMenu(item);
  }
  app.menu.addMenu('web.menu.settings', documentSettingsAppMenu);
}

export * from './menus';
