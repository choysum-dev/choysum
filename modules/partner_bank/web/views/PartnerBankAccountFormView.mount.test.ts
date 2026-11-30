// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import PartnerBankAccountFormView from './PartnerBankAccountFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: {
    push: (to: unknown) => Promise<unknown>;
    currentRoute: { value: { path: string } };
  };
};

test('PartnerBankAccountFormView mount coverage', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter();

  const store = { $id: 'fe-stub-bank-store', records: {}, modelName: 'partner.BankAccount' };
  const mounted = mountApp(PartnerBankAccountFormView as any, {
    props: { store, viewMode: 'create' },
    plugins: [pinia, router as any],
  });
  await flushPromises();
  expect(mounted.el != null).toBe(true);

  mounted.unmount();
});