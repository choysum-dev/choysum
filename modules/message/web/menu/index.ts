// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ChoysumWebApp } from '@/core/web/application';
import { messageSettingsAppMenu } from './menus';

export function setupAppMenu(app: ChoysumWebApp) {
  app.menu.addMenu('web.menu.settings', messageSettingsAppMenu);
}

export * from './menus';
