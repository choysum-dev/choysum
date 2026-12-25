<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="choy-admin-set-password-dialog max-w-md gap-4 p-5"
      :show-close-button="dismissible"
      :dismissible="dismissible"
      data-testid="admin-set-password-dialog"
    >
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ dialogTitle }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{ dialogDescription }}
        </ChoyDialogDescription>
      </ChoyDialogHeader>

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
          <ChoyFieldGroup data-testid="admin-set-password-dialog-body">
            <ChoyVarcharField
              :store="formStore"
              prop="NewPassword"
              :label="_t('New password')"
              orientation="vertical"
              widget="password"
              autocomplete="new-password"
              id="admin-set-password-new"
              name="admin-set-password-new"
              buffer-strategy="live"
              :nullable="false"
              :show-word-limit="false"
              show-inline-error
              inline-error-space="reserve"
              :rules="newPasswordRules"
              data-testid="admin-set-password-new"
            />
            <ChoyVarcharField
              :store="formStore"
              prop="ConfirmPassword"
              :label="_t('Confirm new password')"
              orientation="vertical"
              widget="password"
              autocomplete="new-password"
              id="admin-set-password-confirm"
              name="admin-set-password-confirm"
              buffer-strategy="live"
              :nullable="false"
              :show-word-limit="false"
              show-inline-error
              inline-error-space="reserve"
              :rules="confirmPasswordRules(() => formData.NewPassword)"
              data-testid="admin-set-password-confirm"
            />
          </ChoyFieldGroup>

          <ChoyDialogFooter class="mt-4">
            <ChoyButton
              type="button"
              variant="outline"
              :disabled="saving || loading"
              data-testid="admin-set-password-cancel"
              @click="onFooterCancel"
            >
              {{ _t('Cancel') }}
            </ChoyButton>
            <ChoyAction
              type="submit"
              :busy="saving || loading"
              data-testid="admin-set-password-submit"
            >
              {{ dialogTitle }}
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
import type { ChoyFormDialogViewApi } from '@/web/web/composables/useChoyFormDialogShell';
import { createTranslate } from '@/web/web/i18n';
import { hashPasswordClient } from '@/auth/web/stores/auth/utils';
import { createModelStore } from '@/web/web/stores/registry';
import { adminSetPasswordConfirmRules, adminSetPasswordNewRules } from './admin_set_password';
import { usePublicAuthPolicy } from '@/auth/web/composables/usePublicAuthPolicy';

defineOptions({ name: 'AdminSetPasswordDialog' });

const { _t } = createTranslate('auth', {
  scope: 'web/dialogs/admin-set-password/AdminSetPasswordDialog',
});

/** Hosted by ChoyDialogHost via openDialog (modelValue, not local v-model:open). */
const props = defineProps<{
  modelValue: boolean;
  /** Target auth.User Id. */
  recordId: string;
  /** Target username for $CH$ client hash (required for Login-compatible storage). */
  username?: string;
  /** Called after Password is written successfully (before close). */
  onSuccess?: () => void;
  /** True when the user already has a usable password (Change vs Set copy). */
  hasUsablePassword?: boolean;
}>();

const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const userStore = createModelStore('auth.User');
const saving = ref(false);
const formViewRef = ref<ChoyFormDialogViewApi | null>(null);

const emptyValues = {
  NewPassword: '',
  ConfirmPassword: '',
};

const formStore = createUiModelStore({
  storeId: 'auth.admin-set-password',
  fields: [
    { name: 'NewPassword', label: 'New password', type: 'varchar' },
    { name: 'ConfirmPassword', label: 'Confirm new password', type: 'varchar' },
  ],
  initialValues: emptyValues,
});

const usernameText = computed(() => String(props.username ?? '').trim());
const recordIdText = computed(() => String(props.recordId ?? '').trim());
const isChangePassword = computed(() => props.hasUsablePassword === true);
const dialogTitle = computed(() => (isChangePassword.value ? _t('Change password') : _t('Set password')));
const dialogDescription = computed(() => {
  if (isChangePassword.value) {
    return usernameText.value
      ? _t('Change the login password for %s.', usernameText.value)
      : _t('Change the login password for this user.');
  }
  return usernameText.value
    ? _t('Set a login password for %s.', usernameText.value)
    : _t('Set a login password for this user.');
});

const { policy, refresh } = usePublicAuthPolicy({
  immediate: false,
  active: () => !!props.modelValue,
});
const newPasswordRules = computed(() => adminSetPasswordNewRules(_t, policy.value.PasswordMinLength));
const confirmPasswordRules = (getNew: () => unknown) => adminSetPasswordConfirmRules(_t, getNew);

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
  const formData = ctx.formData || {};
  const newPlain = String(formData.NewPassword ?? '');
  const userId = recordIdText.value;
  const username = usernameText.value;
  if (!userId) {
    ChoyMessage.error(_t('Cannot set password: missing user id'));
    return { handled: true, skipSuccessMessage: true };
  }
  if (!username) {
    ChoyMessage.error(_t('Cannot set password: missing username'));
    return { handled: true, skipSuccessMessage: true };
  }
  saving.value = true;
  try {
    const password = await hashPasswordClient(newPlain, username);
    // Dedicated RPC: Password is not an auth.User field (UpdateById wire encoding rejects it).
    await (userStore as any).SetPassword({ UserId: userId, Password: password });
    props.onSuccess?.();
    ChoyMessage.success(_t('Password set'));
    close();
  } catch (err) {
    const message = err instanceof Error ? String(err.message || '').trim() : String(err ?? '').trim();
    ChoyMessage.error(message || _t('Failed to set password'));
  } finally {
    saving.value = false;
  }
  return { handled: true, skipSuccessMessage: true };
}
</script>
