// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { RouteRecordRaw } from 'vue-router';
import { defineRoute } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';
import '../views/translation_term_actions';

const { _lt } = createTranslate('web', { scope: 'web/route/terminologyRoutes' });

export const terminologyListComponent = () => import('../pages/TranslationTermList.vue');
export const terminologyDetailComponent = () => import('../pages/TranslationTerm.vue');

export const terminologyRoutes: RouteRecordRaw[] = [
  defineRoute('core.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/core',
    name: 'TranslationTermList_core',
    component: terminologyListComponent,
    actions: ['core.action.translation_term_edit'],
    requires: [{ model: 'core.TranslationTerm', method: 'Search' }, { model: 'core.TranslationTerm', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'core', pageKind: 'collection', model: 'core.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'core' } },
  }),
  defineRoute('web.route.terminology_list', {
    sequence: 40,
    title: _lt('Translations'),
    path: 'web/terminology/web',
    name: 'TranslationTermList_web',
    component: terminologyListComponent,
    actions: ['web.action.translation_term_edit'],
    requires: [{ model: 'web.TranslationTerm', method: 'Search' }, { model: 'web.TranslationTerm', method: 'Count' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'web', pageKind: 'collection', model: 'web.TranslationTerm', viewKind: 'list', modelRouteScope: { application: 'web' } },
  }),

  defineRoute('core.route.terminology_detail', {
    sequence: 60,
    title: _lt('Translation Details'),
    path: 'web/terminology/core/:id',
    name: 'TranslationTermDetail_core',
    component: terminologyDetailComponent,
    actions: ['core.action.translation_term_edit'],
    requires: [{ model: 'core.TranslationTerm', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'core', pageKind: 'record', model: 'core.TranslationTerm', modelRouteScope: { application: 'core' } },
  }),

  defineRoute('web.route.terminology_detail', {
    sequence: 60,
    title: _lt('Translation Details'),
    path: 'web/terminology/web/:id',
    name: 'TranslationTermDetail_web',
    component: terminologyDetailComponent,
    actions: ['web.action.translation_term_edit'],
    requires: [{ model: 'web.TranslationTerm', method: 'Browse' }],
    defaultRoles: ['auth.admin'],
    meta: { requiresAuth: true, terminologyApplication: 'web', pageKind: 'record', model: 'web.TranslationTerm', modelRouteScope: { application: 'web' } },
  }),
];
