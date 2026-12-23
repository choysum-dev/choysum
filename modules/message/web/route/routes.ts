// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import '../views/settings_actions';
import { createTranslate } from '@/web/web/i18n';
import {
  terminologyDetailComponent,
  appSettingFormComponent, appSettingListComponent, terminologyListComponent } from '@/web/web/route';
// Register CRUD actions at module load (ids must match defineModelActions).
import '../views/message_actions';
import '../views/notification_actions';
import '../views/follower_actions';
import '../views/message_subtype_actions';
import '../views/channel_actions';
import '../views/channel_member_actions';

const { _lt } = createTranslate('message', { scope: 'web/route/routes' });

export const messageMessageRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.message_list', {
    sequence: 10,
    title: _lt('Messages'),
    path: 'message/messages',
    name: 'MessageList',
    component: () => import('../pages/MessageList.vue'),
    actions: [
      'message.action.message_create',
      'message.action.message_edit',
      'message.action.message_delete',
      'message.action.message_restore',
      'message.action.message_copy',
    ],
    requires: [{ model: 'message.Message', method: 'Search' }, { model: 'message.Message', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'message.Message', viewKind: 'list' },
  }),
  defineRoute('message.route.message_detail', {
    sequence: 20,
    title: _lt('Message'),
    path: 'message/messages/:id',
    name: 'MessageDetail',
    component: () => import('../pages/MessageRecord.vue'),
    actions: [
      'message.action.message_create',
      'message.action.message_edit',
      'message.action.message_delete',
      'message.action.message_restore',
      'message.action.message_copy',
    ],
    requires: [{ model: 'message.Message', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'message.Message' },
  }),
  defineRoute('message.route.message_create', {
    sequence: 30,
    title: _lt('Create Message'),
    path: 'message/messages/new',
    name: 'MessageCreate',
    component: () => import('../pages/MessageRecord.vue'),
    actions: [
      'message.action.message_create',
      'message.action.message_edit',
      'message.action.message_delete',
      'message.action.message_restore',
      'message.action.message_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'message.Message' },
  }),
];

export const messageNotificationRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.notification_list', {
    sequence: 40,
    title: _lt('Notifications'),
    path: 'message/notifications',
    name: 'NotificationList',
    component: () => import('../pages/NotificationList.vue'),
    actions: [
      'message.action.notification_create',
      'message.action.notification_edit',
      'message.action.notification_delete',
      'message.action.notification_restore',
      'message.action.notification_copy',
    ],
    requires: [{ model: 'message.Notification', method: 'Search' }, { model: 'message.Notification', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'message.Notification', viewKind: 'list' },
  }),
  defineRoute('message.route.notification_detail', {
    sequence: 50,
    title: _lt('Notification'),
    path: 'message/notifications/:id',
    name: 'NotificationDetail',
    component: () => import('../pages/Notification.vue'),
    actions: [
      'message.action.notification_create',
      'message.action.notification_edit',
      'message.action.notification_delete',
      'message.action.notification_restore',
      'message.action.notification_copy',
    ],
    requires: [{ model: 'message.Notification', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'message.Notification' },
  }),
  defineRoute('message.route.notification_create', {
    sequence: 60,
    title: _lt('Create Notification'),
    path: 'message/notifications/new',
    name: 'NotificationCreate',
    component: () => import('../pages/Notification.vue'),
    actions: [
      'message.action.notification_create',
      'message.action.notification_edit',
      'message.action.notification_delete',
      'message.action.notification_restore',
      'message.action.notification_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'message.Notification' },
  }),
];

export const messageFollowerRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.follower_list', {
    sequence: 70,
    title: _lt('Followers'),
    path: 'message/followers',
    name: 'FollowerList',
    component: () => import('../pages/FollowerList.vue'),
    actions: [
      'message.action.follower_create',
      'message.action.follower_edit',
      'message.action.follower_delete',
      'message.action.follower_restore',
      'message.action.follower_copy',
    ],
    requires: [{ model: 'message.Follower', method: 'Search' }, { model: 'message.Follower', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'message.Follower', viewKind: 'list' },
  }),
  defineRoute('message.route.follower_detail', {
    sequence: 80,
    title: _lt('Follower'),
    path: 'message/followers/:id',
    name: 'FollowerDetail',
    component: () => import('../pages/Follower.vue'),
    actions: [
      'message.action.follower_create',
      'message.action.follower_edit',
      'message.action.follower_delete',
      'message.action.follower_restore',
      'message.action.follower_copy',
    ],
    requires: [{ model: 'message.Follower', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'message.Follower' },
  }),
  defineRoute('message.route.follower_create', {
    sequence: 90,
    title: _lt('Create Follower'),
    path: 'message/followers/new',
    name: 'FollowerCreate',
    component: () => import('../pages/Follower.vue'),
    actions: [
      'message.action.follower_create',
      'message.action.follower_edit',
      'message.action.follower_delete',
      'message.action.follower_restore',
      'message.action.follower_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'message.Follower' },
  }),
];

export const messageSubtypeRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.subtype_list', {
    sequence: 100,
    title: _lt('Subtypes'),
    path: 'message/subtypes',
    name: 'MessageSubtypeList',
    component: () => import('../pages/MessageSubtypeList.vue'),
    actions: [
      'message.action.message_subtype_create',
      'message.action.message_subtype_edit',
      'message.action.message_subtype_delete',
      'message.action.message_subtype_restore',
      'message.action.message_subtype_copy',
    ],
    requires: [{ model: 'message.MessageSubtype', method: 'Search' }, { model: 'message.MessageSubtype', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'message.MessageSubtype', viewKind: 'list' },
  }),
  defineRoute('message.route.subtype_detail', {
    sequence: 110,
    title: _lt('Subtype'),
    path: 'message/subtypes/:id',
    name: 'MessageSubtypeDetail',
    component: () => import('../pages/MessageSubtype.vue'),
    actions: [
      'message.action.message_subtype_create',
      'message.action.message_subtype_edit',
      'message.action.message_subtype_delete',
      'message.action.message_subtype_restore',
      'message.action.message_subtype_copy',
    ],
    requires: [{ model: 'message.MessageSubtype', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'message.MessageSubtype' },
  }),
  defineRoute('message.route.subtype_create', {
    sequence: 120,
    title: _lt('Create Subtype'),
    path: 'message/subtypes/new',
    name: 'MessageSubtypeCreate',
    component: () => import('../pages/MessageSubtype.vue'),
    actions: [
      'message.action.message_subtype_create',
      'message.action.message_subtype_edit',
      'message.action.message_subtype_delete',
      'message.action.message_subtype_restore',
      'message.action.message_subtype_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'message.MessageSubtype' },
  }),
];

export const messageChannelRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.channel_list', {
    sequence: 130,
    title: _lt('Channels'),
    path: 'message/channels',
    name: 'ChannelList',
    component: () => import('../pages/ChannelList.vue'),
    actions: [
      'message.action.channel_create',
      'message.action.channel_edit',
      'message.action.channel_delete',
      'message.action.channel_restore',
      'message.action.channel_copy',
    ],
    requires: [{ model: 'message.Channel', method: 'Search' }, { model: 'message.Channel', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'collection', model: 'message.Channel', viewKind: 'list' },
  }),
  defineRoute('message.route.channel_detail', {
    sequence: 140,
    title: _lt('Channel'),
    path: 'message/channels/:id',
    name: 'ChannelDetail',
    component: () => import('../pages/Channel.vue'),
    actions: [
      'message.action.channel_create',
      'message.action.channel_edit',
      'message.action.channel_delete',
      'message.action.channel_restore',
      'message.action.channel_copy',
    ],
    requires: [{ model: 'message.Channel', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'message.Channel' },
  }),
  defineRoute('message.route.channel_create', {
    sequence: 150,
    title: _lt('Create Channel'),
    path: 'message/channels/new',
    name: 'ChannelCreate',
    component: () => import('../pages/Channel.vue'),
    actions: [
      'message.action.channel_create',
      'message.action.channel_edit',
      'message.action.channel_delete',
      'message.action.channel_restore',
      'message.action.channel_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'message.Channel' },
  }),
];

export const messageChannelMemberRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.channel_member_list', {
    sequence: 160,
    title: _lt('Channel Members'),
    path: 'message/channel-members',
    name: 'ChannelMemberList',
    component: () => import('../pages/ChannelMemberList.vue'),
    actions: [
      'message.action.channel_member_create',
      'message.action.channel_member_edit',
      'message.action.channel_member_delete',
      'message.action.channel_member_restore',
      'message.action.channel_member_copy',
    ],
    requires: [{ model: 'message.ChannelMember', method: 'Search' }, { model: 'message.ChannelMember', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: {
      requiresAuth: true,
      pageKind: 'collection',
      model: 'message.ChannelMember',
      viewKind: 'list',
    },
  }),
  defineRoute('message.route.channel_member_detail', {
    sequence: 170,
    title: _lt('Channel Member'),
    path: 'message/channel-members/:id',
    name: 'ChannelMemberDetail',
    component: () => import('../pages/ChannelMember.vue'),
    actions: [
      'message.action.channel_member_create',
      'message.action.channel_member_edit',
      'message.action.channel_member_delete',
      'message.action.channel_member_restore',
      'message.action.channel_member_copy',
    ],
    requires: [{ model: 'message.ChannelMember', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'record', model: 'message.ChannelMember' },
  }),
  defineRoute('message.route.channel_member_create', {
    sequence: 180,
    title: _lt('Create Channel Member'),
    path: 'message/channel-members/new',
    name: 'ChannelMemberCreate',
    component: () => import('../pages/ChannelMember.vue'),
    actions: [
      'message.action.channel_member_create',
      'message.action.channel_member_edit',
      'message.action.channel_member_delete',
      'message.action.channel_member_restore',
      'message.action.channel_member_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, pageKind: 'create', model: 'message.ChannelMember' },
  }),
];

export const messageCatalogRoutes: RouteRecordRaw[] = [
  defineRoute('message.route.app_setting_list', {
    sequence: 190,
    title: _lt('Parameters'),
    path: 'web/app-settings/message',
    name: 'AppSettingList_message',
    component: appSettingListComponent,
    actions: [
      'message.action.app_setting_create',
      'message.action.app_setting_edit',
      'message.action.app_setting_delete',
      'message.action.app_setting_copy',
    ],
    requires: [{ model: 'message.AppSetting', method: 'Search' }, { model: 'message.AppSetting', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: {
      requiresAuth: true,
      appSettingApplication: 'message',
      pageKind: 'collection',
      model: 'message.AppSetting',
      viewKind: 'list',
      modelRouteScope: { application: 'message' },
    },
  }),
  defineRoute('message.route.terminology_list', {
    sequence: 200,
    title: _lt('Translations'),
    path: 'web/terminology/message',
    name: 'TranslationTermList_message',
    component: terminologyListComponent,
    actions: ['message.action.translation_term_edit'],
    requires: [{ model: 'message.TranslationTerm', method: 'Search' }, { model: 'message.TranslationTerm', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: {
      requiresAuth: true,
      terminologyApplication: 'message',
      pageKind: 'collection',
      model: 'message.TranslationTerm',
      viewKind: 'list',
      modelRouteScope: { application: 'message' },
    },
  }),
  defineRoute('message.route.app_setting_create', {
    sequence: 71,
    title: _lt('New Parameter'),
    path: 'web/app-settings/message/new',
    name: 'AppSettingCreate_message',
    component: appSettingFormComponent,
    actions: [
      'message.action.app_setting_create',
      'message.action.app_setting_edit',
      'message.action.app_setting_delete',
      'message.action.app_setting_copy',
    ],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'message', pageKind: 'create', model: 'message.AppSetting', modelRouteScope: { application: 'message' } },
  }),
  defineRoute('message.route.app_setting_detail', {
    sequence: 72,
    title: _lt('Parameter'),
    path: 'web/app-settings/message/:id',
    name: 'AppSettingDetail_message',
    component: appSettingFormComponent,
    actions: [
      'message.action.app_setting_create',
      'message.action.app_setting_edit',
      'message.action.app_setting_delete',
      'message.action.app_setting_copy',
    ],
    requires: [{ model: 'message.AppSetting', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, appSettingApplication: 'message', pageKind: 'record', model: 'message.AppSetting', modelRouteScope: { application: 'message' } },
  }),

  defineRoute('message.route.terminology_detail', {
    sequence: 60,
    title: _lt('Translation Details'),
    path: 'web/terminology/message/:id',
    name: 'TranslationTermDetail_message',
    component: terminologyDetailComponent,
    actions: ['message.action.translation_term_edit'],
    requires: [{ model: 'message.TranslationTerm', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'message', pageKind: 'record', model: 'message.TranslationTerm', modelRouteScope: { application: 'message' } },
  }),

];

/** Route table for the auth.admin message Settings browsers. */
export const messageRoutes: RouteRecordRaw[] = [
  ...messageMessageRoutes,
  ...messageNotificationRoutes,
  ...messageFollowerRoutes,
  ...messageSubtypeRoutes,
  ...messageChannelRoutes,
  ...messageChannelMemberRoutes,
  ...messageCatalogRoutes,
];
