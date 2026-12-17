// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0


import { createPinia, setActivePinia } from 'pinia';
import { nextTick, reactive } from 'vue';

import { ChoyMessage, closeAllDialogs, useDialogStack } from '@/web';
import { useAuthStore } from '@/auth/web/stores/auth';
import { replaceStoreFactory } from '@/core/web/stores/registry';
import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { useI18nStore } from '@/web/web/stores/i18nStore';

import PreferencesDialog from './PreferencesDialog.vue';

type PrefSetup = {
  profileIdentityMeta: (formData: Record<string, unknown> | null | undefined) => string;
  nameFields: Array<{ prop: string; label: string; testId: string }> | { value: Array<{ prop: string }> };
  showLanguageSessionHint: (formData: Record<string, unknown>) => boolean;
  showTimezoneBrowserHint: (formData: Record<string, unknown>) => boolean;
  fieldText: (value: unknown) => string;
  onThemeDraftApply: (mode: string, draftDensity?: unknown) => void;
  restoreOpeningThemeIfNeeded: () => void;
  armTabSwitch: (event: MouseEvent) => void;
  onOpenChangePassword: () => void;
  onMissingUserSubmit: () => void;
  onPreferencesSubmit: (ctx: {
    formData: Record<string, unknown>;
    defaultSubmit: () => Promise<Record<string, unknown> | null>;
  }) => Promise<unknown>;
  seedLanguageId: string | { value: string };
  seedTimezone: string | { value: string };
  languageFromSession: boolean | { value: boolean };
  timezoneFromBrowser: boolean | { value: boolean };
  saving: boolean | { value: boolean };
  activeTab: string | { value: string };
  userId: string | { value: string };
};

function unwrapRef<T>(v: T | { value: T }): T {
  if (typeof v === 'object' && v != null && 'value' in (v as object)) {
    return (v as { value: T }).value;
  }
  return v as T;
}

describe('PreferencesDialog helpers / submit / security', () => {
  let restoreLanguage: (() => void) | undefined;
  const languageSearch = fnRecorder(async () => [{ Id: 'lang_en' }]);
  const languageBrowse = fnRecorder(async (id: string) => ({ Id: id, Code: 'en_US' }));
  const messageErrors: string[] = [];
  const messageSuccess: string[] = [];
  let origError: typeof ChoyMessage.error = ChoyMessage.error.bind(ChoyMessage);
  let origSuccess: typeof ChoyMessage.success = ChoyMessage.success.bind(ChoyMessage);

  beforeEach(() => {
    messageErrors.length = 0;
    messageSuccess.length = 0;
    origError ??= ChoyMessage.error.bind(ChoyMessage);
    origSuccess ??= ChoyMessage.success.bind(ChoyMessage);
    ChoyMessage.error = ((msg: string, opts?: Parameters<typeof ChoyMessage.error>[1]) => {
      messageErrors.push(String(msg));
      return origError(msg, opts);
    }) as typeof ChoyMessage.error;
    ChoyMessage.success = ((msg: string, opts?: Parameters<typeof ChoyMessage.success>[1]) => {
      messageSuccess.push(String(msg));
      return origSuccess(msg, opts);
    }) as typeof ChoyMessage.success;

    languageSearch.mockReset();
    languageSearch.mockImplementation(async () => [{ Id: 'lang_en' }]);
    languageBrowse.mockReset();
    languageBrowse.mockImplementation(async (id: string) => ({ Id: id, Code: 'en_US' }));
    restoreLanguage = replaceStoreFactory('base.Language', () => ({
      Search: languageSearch,
      Browse: languageBrowse,
    }));
  });

  afterEach(() => {
    restoreLanguage?.();
    restoreLanguage = undefined;
    ChoyMessage.error = origError;
    ChoyMessage.success = origSuccess;
    try {
      closeAllDialogs();
    } catch {
      /* stack may be empty */
    }
  });

  function mountPrefs(userOverrides: Record<string, unknown> = {}) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useAuthStore() as any;
    auth.currentUser = {
      Id: 'u-pref',
      FirstName: 'Ada',
      LastName: 'Lovelace',
      Email: 'ada@example.com',
      Username: 'ada',
      LanguageId: 'lang_en',
      Timezone: 'UTC',
      Theme: 'light',
      Density: 'comfortable',
      ...userOverrides,
    };
    auth.identity = { userId: String(auth.currentUser.Id || 'u-pref') };
    auth.isAuthenticated = true;
    auth.loadUser = fnRecorder(async () => auth.currentUser);
    auth.refreshToken = fnRecorder(async () => undefined);

    // Seed i18n so Preferences nameFields computed can call getPersonNameFormat.
    const i18n = useI18nStore() as any;
    i18n.lang = 'en_US';
    i18n.activeLanguages = [{ Code: 'en_US' }];
    i18n.formatByCode = {
      en_US: { PersonNameFormat: '{FirstName} {LastName}' },
    };

    const props = reactive({ modelValue: true });
    const m = mountApp(PreferencesDialog as any, {
      props,
      reactiveProps: true,
      plugins: [pinia],
      on: {
        'onUpdate:modelValue': (v: boolean) => {
          props.modelValue = v;
        },
        closed: () => {},
      },
    });
    return { m, props, auth, pinia };
  }

  test('profileIdentityMeta / fieldText helpers', async () => {
    const { m } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as PrefSetup;
    expect(ss.fieldText(null)).toBe('');
    expect(ss.fieldText('  hi ')).toBe('hi');
    expect(ss.profileIdentityMeta({ Email: 'x@y.z', Username: 'ux' })).toMatch(/x@y\.z|ux/);
    // nameFields is covered via template render; reading the computed from setupState
    // can trip i18n store shape quirks under QuickJS — skip direct access here.
    m.unmount();
  });

  test('session language and browser timezone hints', async () => {
    const { m } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as any;
    // setupState is proxyRefs — assign through the proxy, do not poke .value.
    ss.languageFromSession = true;
    ss.seedLanguageId = 'lang_en';
    expect(ss.showLanguageSessionHint({ LanguageId: 'lang_en' })).toBe(true);
    expect(ss.showLanguageSessionHint({ LanguageId: 'other' })).toBe(false);

    ss.timezoneFromBrowser = true;
    ss.seedTimezone = 'Asia/Shanghai';
    expect(ss.showTimezoneBrowserHint({ Timezone: 'Asia/Shanghai' })).toBe(true);
    expect(ss.showTimezoneBrowserHint({ Timezone: 'UTC' })).toBe(false);
    m.unmount();
  });

  test('armTabSwitch suppresses immediate submit; onMissingUserSubmit errors', async () => {
    const { m } = mountPrefs({ Id: '' });
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as PrefSetup;
    const trigger = document.createElement('button');
    trigger.setAttribute('data-slot', 'tabs-trigger');
    const child = document.createElement('span');
    trigger.appendChild(child);
    ss.armTabSwitch({ target: child } as unknown as MouseEvent);

    const defaultSubmit = fnRecorder(async () => ({ Id: 'u-pref' }));
    const suppressed = await ss.onPreferencesSubmit({
      formData: { Theme: 'light', Density: 'comfortable' },
      defaultSubmit,
    });
    expect(suppressed).toMatchObject({ handled: true });
    expect(defaultSubmit.calls.length).toBe(0);

    ss.onMissingUserSubmit();
    expect(messageErrors.some(s => /missing user id/i.test(s))).toBe(true);
    m.unmount();
  });

  test('onThemeDraftApply is idempotent for same mode/density', async () => {
    const { m } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as PrefSetup;
    ss.onThemeDraftApply('dark', 'compact');
    const afterFirst =
      document.documentElement.getAttribute('data-theme') ||
      document.documentElement.className;
    ss.onThemeDraftApply('dark', 'compact');
    const afterSecond =
      document.documentElement.getAttribute('data-theme') ||
      document.documentElement.className;
    expect(afterSecond).toBe(afterFirst);
    ss.restoreOpeningThemeIfNeeded();
    m.unmount();
  });

  test('onOpenChangePassword opens replace dialog when not saving', async () => {
    closeAllDialogs();
    const { m } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as any;
    ss.saving = true;
    ss.onOpenChangePassword();
    expect(useDialogStack().value.length).toBe(0);

    ss.saving = false;
    ss.onOpenChangePassword();
    await flushPromises();
    expect(useDialogStack().value.length).toBeGreaterThan(0);
    const top = useDialogStack().value[useDialogStack().value.length - 1] as any;
    const compName = String(top?.component?.name || top?.component?.__name || '');
    expect(compName).toMatch(/ChangePassword/i);
    closeAllDialogs();
    m.unmount();
  });

  test('onPreferencesSubmit success closes dialog and toasts', async () => {
    const { m, props, auth } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as PrefSetup;
    const defaultSubmit = fnRecorder(async () => ({
      Id: 'u-pref',
      LanguageId: 'lang_en',
      Timezone: 'UTC',
      Theme: 'dark',
      Density: 'compact',
      FirstName: 'Ada',
      LastName: 'Lovelace',
    }));
    const out = await ss.onPreferencesSubmit({
      formData: {
        LanguageId: 'lang_en',
        Timezone: 'UTC',
        Theme: 'dark',
        Density: 'compact',
        FirstName: 'Ada',
        LastName: 'Lovelace',
      },
      defaultSubmit,
    });
    expect(out).toMatchObject({ handled: true, skipSuccessMessage: true });
    expect(defaultSubmit.calls.length).toBe(1);
    expect(messageSuccess.some(s => /Preferences updated/i.test(s))).toBe(true);
    expect(props.modelValue).toBe(false);
    expect(unwrapRef(ss.saving)).toBe(false);
    expect(auth.currentUser.FirstName).toBe('Ada');
    expect(auth.currentUser.Theme).toBe('dark');
    m.unmount();
  });

  test('onPreferencesSubmit surfaces Write failure', async () => {
    const { m, props } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as PrefSetup;
    const defaultSubmit = fnRecorder(async () => {
      throw new Error('write failed');
    });
    await ss.onPreferencesSubmit({
      formData: { Theme: 'light', Density: 'comfortable' },
      defaultSubmit,
    });
    expect(props.modelValue).toBe(true);
    expect(messageErrors.some(s => /write failed/i.test(s))).toBe(true);
    expect(unwrapRef(ss.saving)).toBe(false);
    m.unmount();
  });

  test('load action-error toasts and banner state; Retry calls refresh', async () => {
    const { m } = mountPrefs();
    await flushPromises();
    await nextTick();
    const ss = m.setupState() as PrefSetup & {
      onFormActionError: (p: { action: string; error: Error }) => void;
      onFormLoadSuccess: () => void;
      onLoadRetry: () => Promise<void>;
      clearLoadError: () => void;
      loadErrorMessage: string | { value: string };
      formViewRef: { refresh?: () => Promise<unknown> } | null;
    };

    ss.onFormActionError({ action: 'update', error: new Error('save noise') });
    expect(unwrapRef(ss.loadErrorMessage)).toBe('');
    expect(messageErrors.some(s => /save noise/i.test(s))).toBe(false);

    ss.onFormActionError({ action: 'load', error: new Error('browse offline') });
    await nextTick();
    expect(unwrapRef(ss.loadErrorMessage)).toContain('browse offline');
    expect(messageErrors.some(s => /browse offline/i.test(s))).toBe(true);

    const refresh = fnRecorder(async () => undefined);
    // setupState is proxyRefs — assign the API object, not `{ value: … }`.
    ss.formViewRef = { refresh } as any;
    await ss.onLoadRetry();
    expect(refresh.calls.length).toBe(1);

    const refreshReject = fnRecorder(async () => {
      throw new Error('refresh blew up');
    });
    ss.formViewRef = { refresh: refreshReject } as any;
    ss.clearLoadError();
    await ss.onLoadRetry();
    expect(refreshReject.calls.length).toBe(1);
    expect(unwrapRef(ss.loadErrorMessage)).toContain('refresh blew up');

    ss.onFormLoadSuccess();
    await nextTick();
    expect(unwrapRef(ss.loadErrorMessage)).toBe('');

    ss.onFormActionError({ action: 'load', error: new Error('browse offline again') });
    ss.clearLoadError();
    expect(unwrapRef(ss.loadErrorMessage)).toBe('');
    ss.onFormActionError({ action: 'refresh', error: new Error('refresh failed') });
    expect(unwrapRef(ss.loadErrorMessage)).toContain('refresh failed');
    ss.onFormLoadSuccess();
    expect(unwrapRef(ss.loadErrorMessage)).toBe('');

    m.unmount();
  });
});
