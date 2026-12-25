// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h } from 'vue';
import { createTranslate } from '@/web/web/i18n';

const { _t } = createTranslate('auth', { scope: 'web/views/grant_picker_load_error' });

/** Async picker fallback when the related List view fails to load. */
export const GrantPickerLoadError = defineComponent({
  name: 'GrantPickerLoadError',
  setup() {
    return () => h('p', { role: 'alert' }, _t('Unable to load picker. Close and reopen to retry.'));
  },
});
