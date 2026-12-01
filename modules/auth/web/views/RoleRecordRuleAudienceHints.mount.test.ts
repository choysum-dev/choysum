// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * RoleRecordRuleAudienceHints: grant-everyone warning visibility from form-root draft.
 */

import { defineComponent, h, provide } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import RoleRecordRuleAudienceHints from './RoleRecordRuleAudienceHints.vue';

function mountHints(draft: Record<string, unknown> | null) {
  const Host = defineComponent({
    name: 'AudienceHintsHost',
    setup() {
      provide('form-root', draft == null ? null : { draft });
      return () => h(RoleRecordRuleAudienceHints as any);
    },
  });
  return mountApp(Host as any);
}

test('RoleRecordRuleAudienceHints shows wide-open grant warning for empty RoleId', async () => {
  const warn = mountHints({ Kind: 'grant', RoleId: null });
  await flushPromises();
  expect(warn.text()).toContain('Wide-open grant for all users');
  expect(warn.text()).toContain('Audience and scope are separate');
  warn.unmount();

  const safe = mountHints({ Kind: 'grant', RoleId: 'role-1' });
  await flushPromises();
  expect(safe.text()).toContain('Audience and scope are separate');
  expect(safe.text()).not.toContain('Wide-open grant for all users');
  safe.unmount();
});
