// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('web', { scope: 'web/route/homeRoutes' });

export const homePageComponent = () => import('../pages/Home.vue');

/** Authenticated landing page granted to base.user via defaultRoles. */
export const homeRoutes: RouteRecordRaw[] = [
  defineRoute('web.route.home', {
    sequence: 1,
    title: _lt('Home'),
    path: 'home',
    name: 'Home',
    component: homePageComponent,
    defaultRoles: ['base.user'],
    meta: { requiresAuth: true },
  }),
];
