// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia } from 'pinia';
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate';
import type { ChoysumWebApp } from '@/core/web/application';
import { createAppMenu } from './menu';
import { createI18n } from 'vue-i18n';
import { useI18nStore } from './stores/i18nStore';
import { watch } from 'vue';
import sourceMessages from './i18n/source';
import { createAppRouter } from './router';
import {
  registerAppSettingRoutes,
  registerExportTemplateRoutes,
  registerFieldDefaultRoutes,
  registerHomeRoutes,
  registerPropertyDefinitionRoutes,
  registerTerminologyRoutes,
  registerUserFilterRoutes,
} from './route';
import { registerGlobalDirectives } from './directives';
import { setGlobalRequestContextProvider } from '@/core/rpc/context';
import { createTerminologyCatalogMerger } from './stores/i18nStore/merge';
import { projectTerminologyMessages } from './i18n/terminology';
import {
  exposeBrowserI18nOnWindow,
  notifyComposerMessagesChanged,
  trackComposerMessageRevision,
} from './i18n';
import { detectBrowserTimezone, resolveRequestTimezone } from './utils/requestTimezone';
import { setUserTimeZoneResolver } from './utils/datetime';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  applyChoyThemePreference,
  readChoyThemePreference,
} from './composables/applyChoyThemePreference';
import { bindConnectivityLifecycle } from './stores/connectivityStore';

/** Optional overrides for unit tests; production callers omit this. */
export type SetupAppDeps = {
  registerGlobalDirectives?: typeof registerGlobalDirectives;
  createPinia?: typeof createPinia;
  piniaPluginPersistedstate?: typeof piniaPluginPersistedstate;
  useI18nStore?: typeof useI18nStore;
  setUserTimeZoneResolver?: typeof setUserTimeZoneResolver;
  setGlobalRequestContextProvider?: typeof setGlobalRequestContextProvider;
  resolveRequestTimezone?: typeof resolveRequestTimezone;
  detectBrowserTimezone?: typeof detectBrowserTimezone;
  useAuthStore?: typeof useAuthStore;
  createI18n?: typeof createI18n;
  sourceMessages?: typeof sourceMessages;
  createTerminologyCatalogMerger?: typeof createTerminologyCatalogMerger;
  projectTerminologyMessages?: typeof projectTerminologyMessages;
  exposeBrowserI18nOnWindow?: typeof exposeBrowserI18nOnWindow;
  notifyComposerMessagesChanged?: typeof notifyComposerMessagesChanged;
  trackComposerMessageRevision?: typeof trackComposerMessageRevision;
  createAppRouter?: typeof createAppRouter;
  createAppMenu?: typeof createAppMenu;
  registerHomeRoutes?: typeof registerHomeRoutes;
  registerTerminologyRoutes?: typeof registerTerminologyRoutes;
  registerPropertyDefinitionRoutes?: typeof registerPropertyDefinitionRoutes;
  registerFieldDefaultRoutes?: typeof registerFieldDefaultRoutes;
  registerAppSettingRoutes?: typeof registerAppSettingRoutes;
  registerUserFilterRoutes?: typeof registerUserFilterRoutes;
  registerExportTemplateRoutes?: typeof registerExportTemplateRoutes;
  applyChoyThemePreference?: typeof applyChoyThemePreference;
  readChoyThemePreference?: typeof readChoyThemePreference;
  baseUrl?: string;
  hasWindow?: () => boolean;
};

function pickDep<T>(override: T | undefined, fallback: T): T {
  return override !== undefined ? override : fallback;
}

export function setupApp(app: ChoysumWebApp, deps: SetupAppDeps = {}): void {
  const registerDirectives = pickDep(deps.registerGlobalDirectives, registerGlobalDirectives);
  const makePinia = pickDep(deps.createPinia, createPinia);
  const piniaPersist = pickDep(deps.piniaPluginPersistedstate, piniaPluginPersistedstate);
  const resolveI18nStore = pickDep(deps.useI18nStore, useI18nStore);
  const setTzResolver = pickDep(deps.setUserTimeZoneResolver, setUserTimeZoneResolver);
  const setRequestContext = pickDep(deps.setGlobalRequestContextProvider, setGlobalRequestContextProvider);
  const resolveTz = pickDep(deps.resolveRequestTimezone, resolveRequestTimezone);
  const detectBrowserTz = pickDep(deps.detectBrowserTimezone, detectBrowserTimezone);
  const resolveAuthStore = pickDep(deps.useAuthStore, useAuthStore);
  const makeI18n = pickDep(deps.createI18n, createI18n);
  const messages = pickDep(deps.sourceMessages, sourceMessages);
  const makeTerminologyMerger = pickDep(deps.createTerminologyCatalogMerger, createTerminologyCatalogMerger);
  const projectTerminology = pickDep(deps.projectTerminologyMessages, projectTerminologyMessages);
  const exposeBrowserI18n = pickDep(deps.exposeBrowserI18nOnWindow, exposeBrowserI18nOnWindow);
  const notifyMessagesChanged = pickDep(deps.notifyComposerMessagesChanged, notifyComposerMessagesChanged);
  const trackRevision = pickDep(deps.trackComposerMessageRevision, trackComposerMessageRevision);
  const makeRouter = pickDep(deps.createAppRouter, createAppRouter);
  const makeMenu = pickDep(deps.createAppMenu, createAppMenu);
  const registerHome = pickDep(deps.registerHomeRoutes, registerHomeRoutes);
  const registerTerminology = pickDep(deps.registerTerminologyRoutes, registerTerminologyRoutes);
  const registerPropertyDefinitions = pickDep(
    deps.registerPropertyDefinitionRoutes,
    registerPropertyDefinitionRoutes
  );
  const registerFieldDefaults = pickDep(
    deps.registerFieldDefaultRoutes,
    registerFieldDefaultRoutes
  );
  const registerAppSettings = pickDep(deps.registerAppSettingRoutes, registerAppSettingRoutes);
  const registerUserFilters = pickDep(deps.registerUserFilterRoutes, registerUserFilterRoutes);
  const registerExportTemplates = pickDep(
    deps.registerExportTemplateRoutes,
    registerExportTemplateRoutes
  );
  const applyTheme = pickDep(deps.applyChoyThemePreference, applyChoyThemePreference);
  const readTheme = pickDep(deps.readChoyThemePreference, readChoyThemePreference);
  const baseUrl = pickDep(deps.baseUrl, import.meta.env?.BASE_URL ?? '/');
  const hasWindow = pickDep(deps.hasWindow, () => typeof window !== 'undefined');

  registerDirectives(app);

  const pinia = makePinia().use(piniaPersist);
  app.usePlugin('pinia', pinia, {}, false);

  // Session reachability: wire RPC lifecycle + navigator after Pinia is active.
  if (hasWindow()) {
    bindConnectivityLifecycle();
  }

  const i18nStore = resolveI18nStore();

  setTzResolver(() => {
    try {
      const authStore = resolveAuthStore();
      return (authStore.currentUser as any)?.Timezone ?? (authStore.identity as any)?.metadata?.timezone;
    } catch {
      return null;
    }
  });

  setRequestContext(() => {
    let userTz = '';
    try {
      const authStore = resolveAuthStore();
      userTz = resolveTz(
        (authStore.currentUser as any)?.Timezone ?? (authStore.identity as any)?.metadata?.timezone,
        null
      );
    } catch {
      userTz = '';
    }
    const tz = resolveTz(userTz, detectBrowserTz());
    return {
      lang: i18nStore.activeLanguage.code,
      bcp47: i18nStore.bcp47Locale,
      ...(tz ? { tz } : {}),
    };
  });

  const i18n = makeI18n<false, { [key: string]: any }>({
    legacy: false,
    locale: i18nStore.activeLanguage.code,
    fallbackLocale: 'en_US',
    missingWarn: false,
    fallbackWarn: false,
    messages: {
      en_US: messages,
    },
    postTranslation: trackRevision,
    datetimeFormats: i18nStore.getDateTimeFormats(),
    numberFormats: i18nStore.getNumberFormats(),
  });
  const mergeTerminologyCatalog = makeTerminologyMerger({
    merge: (locale, messagesToMerge) => {
      i18n.global.mergeLocaleMessage(locale, projectTerminology(messagesToMerge));
    },
    notify: notifyMessagesChanged,
  });

  if (hasWindow()) {
    exposeBrowserI18n(i18n.global);
    // Restore persisted theme/density onto documentElement for Choy tokens.
    applyTheme(readTheme());

    // After packaged PO hotreload, catalog hash may change while the SPA stays up.
    // Revalidate cheaply on tab focus / pageshow (prevHash negotiation).
    const onDocumentVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void i18nStore.revalidateTerminologyIfStale();
    };
    window.addEventListener('visibilitychange', () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        onDocumentVisible();
      }
    });
    window.addEventListener('pageshow', onDocumentVisible);
  }

  watch(
    () => i18nStore.activeLanguage.code,
    newLang => {
      i18n.global.locale.value = newLang;
    },
    { immediate: true }
  );

  watch(
    () => i18nStore.lastTerminologyLoad,
    terminology => {
      mergeTerminologyCatalog(terminology, i18nStore.activeLanguage.code);
    }
  );

  app.usePlugin('i18n', i18n);

  const menuPlugin = makeMenu();
  app.usePlugin('menu', menuPlugin);

  const router = makeRouter(baseUrl, i18n.global);
  registerHome(router);
  registerTerminology(router);
  registerPropertyDefinitions(router);
  registerFieldDefaults(router);
  registerAppSettings(router);
  registerUserFilters(router);
  registerExportTemplates(router);
  app.usePlugin('router', router);
}
