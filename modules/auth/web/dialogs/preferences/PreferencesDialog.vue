<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="choy-preferences-dialog flex max-h-[90vh] w-full max-w-lg flex-col gap-0 overflow-hidden p-5"
      :show-close-button="dismissible"
      :dismissible="dismissible"
      data-testid="preferences-dialog"
    >
      <ChoyDialogHeader class="shrink-0 space-y-0 text-start">
        <ChoyDialogTitle>{{ _t('Preferences') }}</ChoyDialogTitle>
      </ChoyDialogHeader>

        <form v-if="!userId" class="mt-4 flex flex-col gap-4" @submit.prevent="onMissingUserSubmit">
          <ChoyDialogFooter>
            <ChoyButton type="button" variant="outline" @click="visible = false">{{ _t('Cancel') }}</ChoyButton>
            <ChoyAction type="button" @execute="onMissingUserSubmit">{{ _t('Save') }}</ChoyAction>
          </ChoyDialogFooter>
        </form>

        <ChoyFormView
          v-else
          ref="formViewRef"
          class="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden"
          :store="userStore"
          :record-id="userId"
          :initial-values="preferencesInitialValues"
          view-mode="edit"
          v-bind="embeddedFormChrome"
          :submit-handler="onPreferencesSubmit"
          :cancel-handler="cancelHandler"
          @surface-cancel="cancelHandler"
          @action-error="onFormActionError"
          @load-success="onFormLoadSuccess"
          @refresh-success="onFormLoadSuccess"
        >
          <template #default="{ formData, loading }">
            <SelfProfileDraftSeeder
              :ready="!loading"
              :language-id="seedLanguageId"
              :timezone="seedTimezone"
              :theme="seedTheme"
              :density="seedDensity"
            />
            <ThemeDraftApplier
              :theme="formData?.Theme"
              :density="formData?.Density"
              :active="visible && !saving"
              @apply="onThemeDraftApply"
            />

            <div
              v-if="loadErrorMessage"
              class="choy-preferences-dialog__load-error mb-2 flex shrink-0 items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              role="alert"
              data-testid="preferences-load-error"
            >
              <p class="min-w-0 flex-1">{{ loadErrorMessage }}</p>
              <div class="flex shrink-0 items-center gap-1">
                <ChoyButton
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="preferences-load-retry"
                  :disabled="saving || loading"
                  @click="onLoadRetry"
                >
                  {{ _t('Retry') }}
                </ChoyButton>
                <ChoyButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="preferences-load-error-dismiss"
                  :disabled="saving"
                  @click="clearLoadError"
                >
                  {{ _t('Close') }}
                </ChoyButton>
              </div>
            </div>

            <!-- Compact identity chrome: First/Last order follows active Language.PersonNameFormat. -->
            <div class="choy-preferences-dialog__profile flex shrink-0 items-start gap-3">
              <div
                v-if="isUserAvatarFieldVisible(collaborationCaps)"
                class="choy-preferences-dialog__avatar w-[72px] shrink-0"
              >
                <ChoyImageField
                  :store="userStore"
                  prop="Avatar"
                  :width="72"
                  :height="72"
                  fit="cover"
                  radius="xl"
                  empty-glyph="user"
                  :drag="false"
                  hide-label
                  hide-help
                  data-testid="preferences-avatar"
                />
              </div>
              <div class="min-w-0 flex-1 space-y-1">
                <div
                  class="choy-preferences-dialog__names grid grid-cols-2 gap-2"
                  data-testid="preferences-name-fields"
                  :data-name-order="nameFieldOrder.join(',')"
                >
                  <ChoyVarcharField
                    v-for="field in nameFields"
                    :key="field.prop"
                    :store="userStore"
                    :prop="field.prop"
                    :label="field.label"
                    hide-help
                    :show-word-limit="false"
                    orientation="vertical"
                    :data-testid="field.testId"
                  />
                </div>
                <div
                  v-if="profileIdentityMeta(formData)"
                  class="truncate text-sm text-foreground/60"
                  data-testid="preferences-identity-meta"
                >
                  {{ profileIdentityMeta(formData) }}
                </div>
              </div>
            </div>

            <ChoyTabs
              v-model="activeTab"
              equal-pane-height
              class="choy-preferences-dialog__tabs mt-2 min-h-0 flex-1 overflow-hidden"
              @mousedown.capture="armTabSwitch"
            >
              <ChoyTab :label="_t('General')" value="general">
                <div class="choy-preferences-dialog__panel overflow-y-auto">
                  <div class="flex flex-col gap-3">
                    <div class="space-y-1.5">
                      <div class="text-sm font-medium text-foreground">{{ _t('Appearance') }}</div>
                      <div class="choy-preferences-dialog__setting">
                        <ChoySelectionField
                          :store="userStore"
                          prop="Theme"
                          :label="_t('Theme')"
                          :help="_t('UI color theme (light, dark, or follow the system).')"
                          :clearable="false"
                          :disabled="saving"
                          orientation="horizontal"
                          :select-props="{ 'data-testid': 'preferences-theme' }"
                        />
                      </div>
                      <div class="choy-preferences-dialog__setting">
                        <ChoySelectionField
                          :store="userStore"
                          prop="Density"
                          :label="_t('Density')"
                          :help="_t('Spacing density for lists and the app shell.')"
                          :clearable="false"
                          :disabled="saving"
                          orientation="horizontal"
                          :select-props="{ 'data-testid': 'preferences-density' }"
                        />
                      </div>
                    </div>

                    <div class="space-y-1.5">
                      <div class="text-sm font-medium text-foreground">{{ _t('Locale') }}</div>
                      <div class="choy-preferences-dialog__setting">
                        <ChoyManyToOneIdField
                          :store="userStore"
                          prop="LanguageId"
                          :label="_t('Language')"
                          :help="_t('Language for the UI and terminology.')"
                          :clearable="false"
                          orientation="horizontal"
                          data-testid="preferences-language"
                        />
                        <div
                          v-if="showLanguageSessionHint(formData)"
                          class="choy-preferences-dialog__hint text-xs text-foreground/60"
                        >
                          {{ _t('Using current session language') }}
                        </div>
                      </div>
                      <div class="choy-preferences-dialog__setting">
                        <ChoySelectionField
                          :store="userStore"
                          prop="Timezone"
                          :label="_t('Timezone')"
                          :help="_t('Display timezone; empty uses browser timezone on first login.')"
                          :clearable="false"
                          orientation="horizontal"
                          :placeholder="_t('Select timezone')"
                          :select-props="{ 'data-testid': 'preferences-timezone' }"
                        />
                        <div
                          v-if="showTimezoneBrowserHint(formData)"
                          class="choy-preferences-dialog__hint text-xs text-foreground/60"
                        >
                          {{ _t('Suggested from your browser') }}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </ChoyTab>

              <ChoyTab :label="_t('Security')" value="security">
                <div class="choy-preferences-dialog__panel overflow-y-auto">
                  <div class="choy-preferences-dialog__setting">
                    <ChoySlotField
                      :label="_t('Password')"
                      :help="_t('Update if compromised or rotating credentials.')"
                      prop="PasswordAction"
                      orientation="horizontal"
                    >
                      <ChoyButton
                        type="button"
                        variant="outline"
                        class="box-border h-control min-h-control shrink-0 px-3 py-0"
                        data-testid="preferences-open-change-password"
                        :disabled="saving"
                        @click="onOpenChangePassword"
                      >
                        {{ _t('Change password') }}
                      </ChoyButton>
                    </ChoySlotField>
                  </div>
                </div>
              </ChoyTab>
            </ChoyTabs>

            <ChoyDialogFooter class="mt-2 shrink-0 border-t border-border pt-2">
              <ChoyButton type="button" variant="outline" :disabled="saving" @click="onFooterCancel">{{
                _t('Cancel')
              }}</ChoyButton>
              <ChoyAction type="submit" :busy="saving || loading">{{
                _t('Save')
              }}</ChoyAction>
            </ChoyDialogFooter>
          </template>
        </ChoyFormView>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ChoyAction,
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoyFormView,
  ChoyImageField,
  ChoyManyToOneIdField,
  ChoyMessage,
  ChoySelectionField,
  ChoySlotField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  openDialog,
  useChoyFormDialogShell,
} from '@/web';
import type { ChoyFormDialogViewApi } from '@/web/web/composables/useChoyFormDialogShell';
import { createTranslate } from '@/web/web/i18n';
import { useAuthStore } from '@/auth/web/stores/auth';
import { afterLangChange, useI18nStore } from '@/web/web/stores/i18nStore';
import { createModelStore } from '@/web/web/stores/registry';
import {
  applyUserLanguagePreference,
  normalizeLanguageId,
} from '@/auth/web/stores/auth/language_preference';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { isUserAvatarFieldVisible } from '@/auth/web/views/user_avatar_visibility';
import { resolveUserMenuMeta } from '@/auth/web/components/layout/user_menu_display_name';
import { SelfProfileDraftSeeder } from './SelfProfileDraftSeeder';
import { ThemeDraftApplier } from './ThemeDraftApplier';
import { preferencesPersonNameFieldOrder } from './preferencesPersonNameOrder';
import ChangePasswordDialog from '@/auth/web/dialogs/change-password/ChangePasswordDialog.vue';
import {
  needsSelfProfileLoad,
  resolveSelfProfileSeedLanguageId,
  resolveSelfProfileSeedTimezone,
} from '@/auth/web/stores/auth/self_profile_seed';
import { runSelfProfileSubmit } from '@/auth/web/stores/auth/self_profile_submit';
import {
  applyUserAppearance,
  resolveDensity,
  resolveThemeMode,
  resolveUserDensity,
  resolveUserThemeMode,
  type ChoyThemeMode,
} from '@/auth/web/stores/auth/user_appearance';
import { readChoyThemePreference } from '@/web/web/composables/applyChoyThemePreference';
defineOptions({ name: 'PreferencesDialog' });

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [boolean]; closed: [] }>();

const { _t } = createTranslate('auth', { scope: 'web/dialogs/preferences/PreferencesDialog' });
const authStore = useAuthStore();
const i18nStore = useI18nStore();
const collaborationCaps = useReactiveCollaborationCaps();
const userStore = createModelStore('auth.User');
const languageStore = createModelStore('base.Language');

/** Last Theme/Density applied to the shell from this dialog (avoids re-apply loops). */
let lastAppliedTheme = '';
let lastAppliedDensity = '';
/** Target shell appearance on dismiss: opening capture, or the last successfully saved values. */
let openedTheme = '';
let openedDensity = '';
let openGeneration = 0;

const visible = computed({
  get: () => props.modelValue,
  set: v => {
    emit('update:modelValue', v);
    if (!v) emit('closed');
  },
});

const formViewRef = ref<ChoyFormDialogViewApi | null>(null);
const saving = ref(false);
/** Soft-fail load/refresh message shown as an in-dialog banner (edit mode has no BusyHost surface). */
const loadErrorMessage = ref('');

function clearLoadError(): void {
  loadErrorMessage.value = '';
}

function onFormLoadSuccess(): void {
  clearLoadError();
}

function onFormActionError(payload: {
  action: 'load' | 'create' | 'update' | 'delete' | 'refresh';
  error: Error;
}): void {
  if (payload.action !== 'load' && payload.action !== 'refresh') return;
  const message =
    (payload.error && String(payload.error.message || '').trim()) ||
    _t('Failed to load preferences');
  loadErrorMessage.value = message;
  ChoyMessage.error(message);
}

async function onLoadRetry(): Promise<void> {
  const api = formViewRef.value as ChoyFormDialogViewApi & { refresh?: () => Promise<unknown> };
  if (!api?.refresh) return;
  try {
    await api.refresh();
  } catch (err) {
    onFormActionError({ action: 'refresh', error: err as Error });
  }
}

const {
  embeddedFormChrome,
  cancelHandler,
  onFooterCancel,
  dismissible,
} = useChoyFormDialogShell({
  onClose: () => {
    visible.value = false;
  },
  formViewRef,
  saving,
});

let suppressFormSubmitUntil = 0;
function armTabSwitch(event: MouseEvent): void {
  const el = event.target as HTMLElement | null;
  if (!el?.closest?.('[data-slot="tabs-trigger"]')) return;
  suppressFormSubmitUntil = Date.now() + 300;
}

function onOpenChangePassword(): void {
  if (saving.value) return;
  // replace: dialog service unmounts preferences (silent draft discard).
  openDialog({ component: ChangePasswordDialog, mode: 'replace' });
}

const currentUser = computed(() => authStore.currentUser as any);
const userId = computed(() => String(currentUser.value?.Id || authStore.identity?.userId || '').trim());
/** Session snapshot for offline soft-fail edit frame (Browse may fail). */
const preferencesInitialValues = computed(() => {
  const u = currentUser.value || {};
  const local = readChoyThemePreference();
  return {
    Id: userId.value || undefined,
    FirstName: u.FirstName,
    LastName: u.LastName,
    Email: u.Email,
    Username: u.Username,
    Avatar: u.Avatar,
    LanguageId: u.LanguageId,
    Timezone: u.Timezone,
    Theme: resolveUserThemeMode(u, local.theme),
    Density: resolveUserDensity(u, local.density),
  };
});
const seedLanguageId = ref('');
const seedTimezone = ref('');
const seedTheme = ref('');
const seedDensity = ref('');
const languageFromSession = ref(false);
const timezoneFromBrowser = ref(false);
const activeTab = ref('general');

/** Readonly identity under name fields: username · email (whichever is set). */
function profileIdentityMeta(formData: Record<string, unknown> | null | undefined): string {
  const user = currentUser.value || {};
  return resolveUserMenuMeta({
    email: formData?.Email ?? user.Email,
    username: formData?.Username ?? user.Username,
  });
}

/** Active UI Language.PersonNameFormat drives First/Last input order (updates after Language save / setLang). */
const nameFieldOrder = computed(() => preferencesPersonNameFieldOrder(i18nStore.getPersonNameFormat()));
const nameFields = computed(() =>
  nameFieldOrder.value.map(prop =>
    prop === 'FirstName'
      ? { prop, label: _t('First name'), testId: 'preferences-first-name' }
      : { prop, label: _t('Last name'), testId: 'preferences-last-name' },
  ),
);

function fieldText(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function showLanguageSessionHint(formData: Record<string, unknown>): boolean {
  const seed = normalizeLanguageId(seedLanguageId.value);
  if (!languageFromSession.value || !seed) return false;
  return normalizeLanguageId(formData?.LanguageId) === seed;
}

function showTimezoneBrowserHint(formData: Record<string, unknown>): boolean {
  const seed = fieldText(seedTimezone.value);
  if (!timezoneFromBrowser.value || !seed) return false;
  return fieldText(formData?.Timezone) === seed;
}

/** Live-apply Theme (and draft Density) from the form to the shell; persisted on submit. */
function onThemeDraftApply(mode: ChoyThemeMode, draftDensity?: unknown): void {
  const density = resolveUserDensity(
    { Density: draftDensity ?? (currentUser.value as { Density?: unknown } | null | undefined)?.Density },
    readChoyThemePreference().density,
  );
  if (mode === lastAppliedTheme && density === lastAppliedDensity) return;
  lastAppliedTheme = mode;
  lastAppliedDensity = density;
  applyUserAppearance(mode, density);
}

function restoreOpeningThemeIfNeeded(): void {
  // Sync shell to opening (or last saved) theme+density — including density-only previews.
  const mode = resolveThemeMode(openedTheme);
  const density = resolveDensity(openedDensity);
  if (mode === lastAppliedTheme && density === lastAppliedDensity) return;
  lastAppliedTheme = mode;
  lastAppliedDensity = density;
  applyUserAppearance(mode, density);
}

async function openAndLoad() {
  const gen = ++openGeneration;
  activeTab.value = 'general';
  clearLoadError();
  // Capture shell appearance before any await so early dismiss restores correctly.
  const local = readChoyThemePreference();
  openedTheme = resolveThemeMode(local.theme);
  openedDensity = resolveUserDensity(currentUser.value, local.density);
  lastAppliedTheme = openedTheme;
  lastAppliedDensity = openedDensity;

  if (authStore.isAuthenticated && needsSelfProfileLoad(currentUser.value)) {
    try {
      await authStore.loadUser(false);
    } catch {
      // Fall back to whatever is already in auth state / identity.
    }
  }
  // Dismissed (or a newer open) while loading: do not overwrite restore state.
  if (gen !== openGeneration || !props.modelValue) return;

  seedTheme.value = resolveUserThemeMode(currentUser.value, local.theme);
  seedDensity.value = resolveUserDensity(currentUser.value, local.density);

  const tz = resolveSelfProfileSeedTimezone(currentUser.value?.Timezone);
  seedTimezone.value = tz.seedTimezone;
  timezoneFromBrowser.value = tz.timezoneFromBrowser;

  const lang = await resolveSelfProfileSeedLanguageId({
    languageId: currentUser.value?.LanguageId,
    sessionTerminologyLang: i18nStore.activeLanguage.code,
    searchLanguageByCode: async code => {
      const rows = (await (languageStore as any).Search(
        { And: [['Code', '=', code], ['IsActive', '=', true]] } as any,
        { fields: ['Id'], limit: 1 } as any,
      )) as Array<{ Id?: string }>;
      return String(rows?.[0]?.Id || '').trim();
    },
  });
  if (gen !== openGeneration || !props.modelValue) return;
  seedLanguageId.value = lang.seedLanguageId;
  languageFromSession.value = lang.languageFromSession;
}

watch(
  () => props.modelValue,
  async open => {
    if (open) {
      await openAndLoad();
      return;
    }
    restoreOpeningThemeIfNeeded();
  },
);

onMounted(async () => {
  if (!props.modelValue) return;
  await openAndLoad();
});

onBeforeUnmount(() => {
  // replace/closeAllDialogs unmount without flipping modelValue; restore previewed theme.
  restoreOpeningThemeIfNeeded();
});

const missingUserMessage = () => _t('Cannot update preferences: missing user id');

function onMissingUserSubmit() {
  ChoyMessage.error(missingUserMessage());
}

async function onPreferencesSubmit(ctx: {
  formData: Record<string, unknown>;
  defaultSubmit: () => Promise<Record<string, unknown> | null>;
}) {
  if (Date.now() < suppressFormSubmitUntil) {
    return { handled: true, skipSuccessMessage: true };
  }
  saving.value = true;
  try {
    await runSelfProfileSubmit({
      userId: userId.value,
      hasCurrentUserId: Boolean(currentUser.value?.Id),
      loadUser: () => authStore.loadUser(true),
      missingUserMessage: missingUserMessage(),
      defaultSubmit: async () => (await ctx.defaultSubmit()) as Record<string, unknown> | null,
      formData: (ctx.formData || {}) as Record<string, unknown>,
      patchCurrentUser: (languageId, timezone, theme, density) => {
        const user = authStore.currentUser as Record<string, unknown> | null | undefined;
        if (!user) return;
        user.LanguageId = languageId;
        user.Timezone = timezone;
        user.Theme = theme;
        user.Density = density;
        const firstName = ctx.formData?.FirstName;
        const lastName = ctx.formData?.LastName;
        const avatar = ctx.formData?.Avatar;
        if (firstName != null) user.FirstName = firstName;
        if (lastName != null) user.LastName = lastName;
        if (avatar != null) user.Avatar = avatar;
      },
      applyLanguage: languageId =>
        applyUserLanguagePreference({
          languageId,
          browseLanguage: (id, fields) => (languageStore as any).Browse(id, fields),
          setLang: k => i18nStore.setLang(k),
          getCurrentLang: () => i18nStore.lang,
        }),
      applyAppearance: (theme, density) => {
        const applied = applyUserAppearance(theme, density);
        lastAppliedTheme = applied.theme;
        lastAppliedDensity = applied.density;
        // Remember the saved appearance so dismiss after a later draft tweak restores it.
        openedTheme = applied.theme;
        openedDensity = applied.density;
      },
      refreshToken: () => authStore.refreshToken(true),
      afterLangChange: () => afterLangChange(),
      onSuccess: () => {
        openedTheme = lastAppliedTheme;
        openedDensity = lastAppliedDensity;
        ChoyMessage.success(_t('Preferences updated'));
        visible.value = false;
      },
      onError: message => {
        ChoyMessage.error(message);
      },
      failedMessage: _t('Failed to update preferences'),
    });
  } finally {
    saving.value = false;
  }
  return { handled: true, skipSuccessMessage: true };
}
</script>

<style scoped>
/* Circular 72px avatar chrome; labels/help are hidden via field props. */
.choy-preferences-dialog__avatar :deep(.choy-field-base),
.choy-preferences-dialog__avatar :deep([data-slot='form-item']) {
  gap: 0;
}
.choy-preferences-dialog__avatar :deep(.choy-image-field),
.choy-preferences-dialog__avatar :deep(.choy-image-avatar),
.choy-preferences-dialog__avatar :deep(.choy-image-avatar__media) {
  width: 72px;
  height: 72px;
  border-radius: 9999px;
}

/* Compact name labels above inputs. */
.choy-preferences-dialog__names :deep(.choy-field-base) {
  gap: 0.25rem;
}
.choy-preferences-dialog__names :deep(.choy-field-base__label-row) {
  min-height: 0;
}

/*
 * Beat ChoyTabs line rule (.choy-tabs[data-variant=line] … padding-top: 1rem)
 * which outranks a single-class :deep selector.
 */
.choy-preferences-dialog__tabs.choy-tabs[data-variant='line'] :deep([data-slot='tabs-content']) {
  padding-top: 0.5rem;
}

/* Settings rows: Field chrome owns label|control; compact label track via tokens. */
.choy-preferences-dialog {
  --choy-field-label-min: 4.5rem;
  --choy-field-label-max: 4.5rem;
}
.choy-preferences-dialog__setting :deep([data-anchor='choy.field-base'][data-orientation='horizontal']) {
  gap: var(--choy-field-label-control-gap);
}
.choy-preferences-dialog__setting :deep(.choy-field-base__content) {
  min-width: 0;
}
.choy-preferences-dialog__hint {
  margin-top: 0.25rem;
  margin-inline-start: calc(var(--choy-field-label-min) + var(--choy-field-label-control-gap));
}
</style>
