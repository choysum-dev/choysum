<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="choy-change-password-dialog max-w-md gap-4 p-5"
      :show-close-button="dismissible"
      :dismissible="dismissible"
      data-testid="change-password-dialog"
    >
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ _t('Change password') }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{ _t('Update if compromised or rotating credentials.') }}
        </ChoyDialogDescription>
      </ChoyDialogHeader>

      <!-- Local FormView (not auth.User): same command-form pattern as Login/Register. -->
      <ChoyFormView
        ref="formViewRef"
        :store="formStore"
        view-mode="create"
        v-bind="embeddedFormChrome"
        :initial-values="emptyValues"
        :submit-handler="onSubmit"
        :cancel-handler="cancelHandler"
      >
        <template #default="{ formData, loading }">
          <ChoyFieldGroup>
            <ChoyVarcharField
              :store="formStore"
              prop="CurrentPassword"
              :label="_t('Current password')"
              orientation="vertical"
              widget="password"
              autocomplete="current-password"
              id="change-password-current"
              name="current-password"
              buffer-strategy="live"
              :nullable="false"
              :show-word-limit="false"
              show-inline-error
              inline-error-space="reserve"
              :rules="currentPasswordRules"
              data-testid="change-password-current"
            />
            <ChoyVarcharField
              :store="formStore"
              prop="NewPassword"
              :label="_t('New password')"
              orientation="vertical"
              widget="password"
              autocomplete="new-password"
              id="change-password-new"
              name="new-password"
              buffer-strategy="live"
              :nullable="false"
              :show-word-limit="false"
              show-inline-error
              inline-error-space="reserve"
              :rules="newPasswordRules(() => formData.CurrentPassword)"
              data-testid="change-password-new"
            />
            <ChoyVarcharField
              :store="formStore"
              prop="ConfirmPassword"
              :label="_t('Confirm new password')"
              orientation="vertical"
              widget="password"
              autocomplete="new-password"
              id="change-password-confirm"
              name="confirm-password"
              buffer-strategy="live"
              :nullable="false"
              :show-word-limit="false"
              show-inline-error
              inline-error-space="reserve"
              :rules="confirmPasswordRules(() => formData.NewPassword)"
              data-testid="change-password-confirm"
            />
          </ChoyFieldGroup>

          <ChoyDialogFooter class="mt-4">
            <ChoyButton type="button" variant="outline" :disabled="saving || loading" @click="onFooterCancel">{{
              _t('Cancel')
            }}</ChoyButton>
            <ChoyAction
              type="submit"
              :busy="saving || loading"
              data-testid="change-password-submit"
            >
              {{ _t('Change password') }}
            </ChoyAction>
          </ChoyDialogFooter>
        </template>
      </ChoyFormView>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ChoyAction,
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogDescription,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoyFieldGroup,
  ChoyFormView,
  ChoyMessage,
  ChoyVarcharField,
  createUiModelStore,
  useChoyFormDialogShell,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { useAuthStore } from '@/auth/web/stores/auth';
import { usePublicAuthPolicy } from '@/auth/web/composables/usePublicAuthPolicy';
import { hashPasswordClient } from '@/auth/web/stores/auth/utils';
import { createModelStore } from '@/web/web/stores/registry';
import {
  changePasswordConfirmRules,
  changePasswordCurrentRules,
  changePasswordNewRules,
} from './change_password';
import type { ChoyFormDialogViewApi } from '@/web/web/composables/useChoyFormDialogShell';

defineOptions({ name: 'ChangePasswordDialog' });

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const { _t } = createTranslate('auth', {
  scope: 'web/dialogs/change-password/ChangePasswordDialog',
});
const authStore = useAuthStore();
const userStore = createModelStore('auth.User');
const saving = ref(false);
const formViewRef = ref<ChoyFormDialogViewApi | null>(null);

const emptyValues = {
  CurrentPassword: '',
  NewPassword: '',
  ConfirmPassword: '',
};

const formStore = createUiModelStore({
  storeId: 'auth.change-password',
  fields: [
    { name: 'CurrentPassword', label: 'Current password', type: 'varchar' },
    { name: 'NewPassword', label: 'New password', type: 'varchar' },
    { name: 'ConfirmPassword', label: 'Confirm new password', type: 'varchar' },
  ],
  initialValues: emptyValues,
});

const { policy, refresh } = usePublicAuthPolicy({
  immediate: false,
  active: () => !!props.modelValue,
});
const currentPasswordRules = computed(() => changePasswordCurrentRules(_t));
const newPasswordRules = (getCurrent: () => unknown) =>
  changePasswordNewRules(_t, getCurrent, policy.value.PasswordMinLength);
const confirmPasswordRules = (getNew: () => unknown) =>
  changePasswordConfirmRules(_t, getNew);

const visible = computed({
  get: () => props.modelValue,
  set: v => emit('update:modelValue', v),
});

function close(): void {
  visible.value = false;
}

const {
  embeddedFormChrome,
  cancelHandler,
  onFooterCancel,
  dismissible,
} = useChoyFormDialogShell({
  onClose: close,
  formViewRef,
  saving,
});

function resetForm(): void {
  formStore.setField('CurrentPassword', '');
  formStore.setField('NewPassword', '');
  formStore.setField('ConfirmPassword', '');
}

watch(
  () => props.modelValue,
  open => {
    if (!open) return;
    resetForm();
    void refresh(true);
  },
  { immediate: true },
);

async function onSubmit(ctx: { formData: Record<string, unknown> }) {
  // Field rules + FormView validate run first; this path is RPC-only.
  const formData = ctx.formData || {};
  const currentPlain = String(formData.CurrentPassword ?? '');
  const newPlain = String(formData.NewPassword ?? '');
  const username = String((authStore.currentUser as any)?.Username || '').trim();
  if (!username) {
    ChoyMessage.error(_t('Cannot change password: missing username'));
    return { handled: true, skipSuccessMessage: true };
  }
  saving.value = true;
  try {
    const currentPassword = await hashPasswordClient(currentPlain, username);
    const newPassword = await hashPasswordClient(newPlain, username);
    await (userStore as any).ChangePassword({
      CurrentPassword: currentPassword,
      NewPassword: newPassword,
    });
    try {
      await authStore.refreshToken(true);
    } catch {
      // Password already changed; keep session if refresh fails.
    }
    ChoyMessage.success(_t('Password changed'));
    close();
  } catch (err) {
    const message = err instanceof Error ? String(err.message || '').trim() : String(err ?? '').trim();
    ChoyMessage.error(message || _t('Failed to change password'));
  } finally {
    saving.value = false;
  }
  return { handled: true, skipSuccessMessage: true };
}
</script>
