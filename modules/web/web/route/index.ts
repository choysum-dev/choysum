// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { Router } from 'vue-router';
import { terminologyDetailComponent, terminologyListComponent, terminologyRoutes } from './terminologyRoutes';
import {
  propertyDefinitionFormComponent,
  propertyDefinitionListComponent,
  propertyDefinitionRoutes,
} from './propertyDefinitionRoutes';
import {
  fieldDefaultFormComponent,
  fieldDefaultListComponent,
  fieldDefaultRoutes,
} from './fieldDefaultRoutes';
import {
  appSettingFormComponent,
  appSettingListComponent,
  appSettingRoutes,
} from './appSettingRoutes';
import { userFilterListComponent, userFilterRoutes } from './userFilterRoutes';
import { exportTemplateListComponent, exportTemplateRoutes } from './exportTemplateRoutes';
import { homePageComponent, homeRoutes } from './homeRoutes';

/** Register the authenticated Home landing page under the app shell. */
export function registerHomeRoutes(router: Router): void {
  for (const route of homeRoutes) {
    router.addRoute('AppLayout', route);
  }
}

/** Register Settings → {app} → Translations pages under the authenticated shell layout. */
export function registerTerminologyRoutes(router: Router): void {
  for (const route of terminologyRoutes) {
    router.addRoute('AppLayout', route);
  }
}

/** Register Settings → {app} → Property Definitions pages under the authenticated shell layout. */
export function registerPropertyDefinitionRoutes(router: Router): void {
  for (const route of propertyDefinitionRoutes) {
    router.addRoute('AppLayout', route);
  }
}

/** Register Settings → {app} → Field Defaults pages under the authenticated shell layout. */
export function registerFieldDefaultRoutes(router: Router): void {
  for (const route of fieldDefaultRoutes) {
    router.addRoute('AppLayout', route);
  }
}

/** Register Settings → {app} → Parameters (AppSetting) pages under the authenticated shell layout. */
export function registerAppSettingRoutes(router: Router): void {
  for (const route of appSettingRoutes) {
    router.addRoute('AppLayout', route);
  }
}

/** Register Settings → web → Saved Filters (UserFilter) admin ledger. */
export function registerUserFilterRoutes(router: Router): void {
  for (const route of userFilterRoutes) {
    router.addRoute('AppLayout', route);
  }
}

/** Register Settings → web → Export Templates admin ledger. */
export function registerExportTemplateRoutes(router: Router): void {
  for (const route of exportTemplateRoutes) {
    router.addRoute('AppLayout', route);
  }
}

export {
  appSettingFormComponent,
  fieldDefaultFormComponent,
  propertyDefinitionFormComponent,
  terminologyDetailComponent,
  homePageComponent,
  homeRoutes,
  terminologyListComponent,
  terminologyRoutes,
  propertyDefinitionListComponent,
  propertyDefinitionRoutes,
  fieldDefaultListComponent,
  fieldDefaultRoutes,
  appSettingListComponent,
  appSettingRoutes,
  userFilterListComponent,
  userFilterRoutes,
  exportTemplateListComponent,
  exportTemplateRoutes,
};
