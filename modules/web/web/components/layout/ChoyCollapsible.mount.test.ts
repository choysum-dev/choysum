// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h, nextTick, ref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyCollapsible from './ChoyCollapsible.vue';

describe('ChoyCollapsible mount', () => {
  test('starts collapsed and toggles open via trigger', async () => {
    const open = ref(false);
    const mounted = mountApp(
      {
        setup() {
          return () =>
            h(
              ChoyCollapsible as any,
              {
                open: open.value,
                title: 'Customize fields…',
                'onUpdate:open': (v: boolean) => {
                  open.value = v;
                },
              },
              {
                default: () => h('div', { 'data-testid': 'body' }, 'Body'),
              },
            );
        },
      } as any,
    );
    await flushPromises();

    expect(mounted.q('[data-testid=choy-collapsible]')).not.toBeNull();
    expect(mounted.text()).toContain('Customize fields…');
    expect(mounted.q('[data-testid=body]')).toBeNull();

    (mounted.q('[data-testid=choy-collapsible-trigger]') as HTMLElement).click();
    await nextTick();
    await flushPromises();
    expect(open.value).toBe(true);

    mounted.unmount();
  });

  test('renders trigger slot when provided', async () => {
    const mounted = mountApp(ChoyCollapsible as any, {
      props: { open: true },
      slots: {
        trigger: () => 'Custom trigger',
        default: () => h('span', { 'data-testid': 'open-body' }, 'Open'),
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('Custom trigger');
    expect(mounted.q('[data-testid=open-body]')).not.toBeNull();
    mounted.unmount();
  });
});
