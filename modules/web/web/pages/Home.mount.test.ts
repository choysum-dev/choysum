// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { flushPromises, mountApp, stub } from '@/web/web/__tests__/mountApp';
import Home from './Home.vue';

test('Home.vue renders the landing title', async () => {
  setActivePinia(createPinia());
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
  const mounted = mountApp(Home as any, {
    plugins: [i18n],
    stubs: {
      ChoyPage: stub('ChoyPage'),
    },
  });
  await flushPromises();
  expect(mounted.root).toBeTruthy();
  expect(mounted.text()).toMatch(/Welcome/);
  mounted.unmount();
});
