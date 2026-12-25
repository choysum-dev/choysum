// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useAuthStore } from '@/auth/web/stores/auth';
import SwitchCompany from './SwitchCompany.vue';

test('SwitchCompany allowlist uses User.CompanyIds without the primary CompanyId fallback', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore(pinia);
  (auth as any).identity = {
    userId: 'u-switch',
    metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'], allowedCompanyIds: ['c1'] },
  };
  const g = globalThis as typeof globalThis & {
    __choysumFeCreateModelStore?: (model: string) => unknown;
  };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model === 'auth.User') {
      return {
        Browse: async () => ({
          Id: 'u-switch',
          CompanyId: { Id: 'c-primary', DisplayName: 'Primary' },
          CompanyIds: [{ Id: 'c2', DisplayName: 'Branch' }],
        }),
      };
    }
    if (model === 'base.Company') {
      return {
        Search: async () => [
          { Id: 'c1', DisplayName: 'Main' },
          { Id: 'c2', DisplayName: 'Branch' },
        ],
      };
    }
    return previous ? previous(model) : null;
  };
  const mounted = mountApp(SwitchCompany as any, {
    props: { variant: 'toolbar' },
    plugins: [pinia],
  });
  try {
    await flushPromises();
    await flushPromises();
    const ss = mounted.setupState() as any;
    const allowed = ss.allowedCompanyIds?.value ?? ss.allowedCompanyIds ?? [];
    expect(Array.isArray(allowed)).toBe(true);
    expect(allowed).toContain('c2');
    expect(allowed).not.toContain('c-primary');
  } finally {
    mounted.unmount();
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  }
});
