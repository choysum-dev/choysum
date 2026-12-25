// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { MenuItem } from '@/core/web/menu';
import { defineMenu } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('message', { scope: 'web/menu/menus' });

/** Settings → message: Parameters/Translations then technical browsers. */
export const messageSettingsAppMenu: MenuItem = defineMenu('message.menu.settings_app', {
  // Settings app row is the application id; do not wrap in _lt.
  title: 'message',
  sequence: 28,
  parentMenu: 'web.menu.settings',
  defaultRoles: ['auth.admin'],
  children: [
    defineMenu('message.menu.app_settings_parameters', {
      title: _lt('Parameters'),
      path: '/web/app-settings/message',
      sequence: 10,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.terminology', {
      title: _lt('Translations'),
      path: '/web/terminology/message',
      sequence: 20,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.message_list', {
      title: _lt('Messages'),
      path: '/message/messages',
      sequence: 30,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.notification_list', {
      title: _lt('Notifications'),
      path: '/message/notifications',
      sequence: 40,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.follower_list', {
      title: _lt('Followers'),
      path: '/message/followers',
      sequence: 50,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.subtype_list', {
      title: _lt('Subtypes'),
      path: '/message/subtypes',
      sequence: 60,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.channel_list', {
      title: _lt('Channels'),
      path: '/message/channels',
      sequence: 70,
      defaultRoles: ['auth.admin'],
    }),
    defineMenu('message.menu.channel_member_list', {
      title: _lt('Channel Members'),
      path: '/message/channel-members',
      sequence: 80,
      defaultRoles: ['auth.admin'],
    }),
  ],
});
