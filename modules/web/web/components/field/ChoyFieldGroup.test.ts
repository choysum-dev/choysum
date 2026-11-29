// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyFieldGroup from './ChoyFieldGroup.vue';

describe('ChoyFieldGroup', () => {
  test('renders a gap-0 vertical stack with product data-slot', async () => {
    const w = mountApp(ChoyFieldGroup as any, {
      props: { class: 'login-fields', 'data-testid': 'field-group' },
      slots: { default: () => 'note' },
    });
    try {
      await flushPromises();
      const root = w.q('[data-testid="field-group"]') as HTMLElement | null;
      expect(root).not.toBeNull();
      expect(root?.getAttribute('data-slot')).toBe('choy-field-group');
      expect(root?.className).toContain('flex');
      expect(root?.className).toContain('flex-col');
      expect(root?.className).toContain('gap-0');
      expect(root?.className).toContain('login-fields');
      expect((root?.textContent || '').trim()).toBe('note');
    } finally {
      w.unmount();
    }
  });
});
