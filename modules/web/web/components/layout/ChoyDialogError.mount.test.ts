// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyDialogError from './ChoyDialogError.vue';

describe('ChoyDialogError mount', () => {
  test('renders nothing without message or slot', async () => {
    const mounted = mountApp(ChoyDialogError as any);
    await flushPromises();
    expect(mounted.q('[data-testid=choy-dialog-error]')).toBeNull();
    mounted.unmount();
  });

  test('renders message with destructive variant by default', async () => {
    const mounted = mountApp(ChoyDialogError as any, {
      props: { message: 'Export failed', class: 'mt-1' },
    });
    await flushPromises();
    const el = mounted.q('[data-testid=choy-dialog-error]') as HTMLElement | null;
    expect(el).not.toBeNull();
    expect(el?.getAttribute('role')).toBe('alert');
    expect(el?.getAttribute('data-variant')).toBe('destructive');
    expect(el?.className || '').toContain('text-destructive');
    expect(el?.className || '').toContain('mt-1');
    expect(mounted.text()).toContain('Export failed');
    mounted.unmount();
  });

  test('supports success variant and default slot', async () => {
    const mounted = mountApp(ChoyDialogError as any, {
      props: { variant: 'success' },
      slots: {
        default: () => h('strong', 'Done'),
      },
    });
    await flushPromises();
    const el = mounted.q('[data-testid=choy-dialog-error]') as HTMLElement | null;
    expect(el?.getAttribute('data-variant')).toBe('success');
    expect(el?.className || '').toContain('text-success');
    expect(mounted.text()).toContain('Done');
    mounted.unmount();
  });

  test('supports warning variant', async () => {
    const mounted = mountApp(ChoyDialogError as any, {
      props: { message: 'Extra columns ignored', variant: 'warning' },
    });
    await flushPromises();
    const el = mounted.q('[data-testid=choy-dialog-error]') as HTMLElement | null;
    expect(el?.getAttribute('data-variant')).toBe('warning');
    expect(el?.className || '').toContain('text-warning');
    expect(mounted.text()).toContain('Extra columns ignored');
    mounted.unmount();
  });
});
