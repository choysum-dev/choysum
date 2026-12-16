// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, provide, ref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { FORM_PANE_FORCE_MOUNT_KEY } from '@/web/web/composables/formPaneForceMount';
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

  test('Form pane context keeps collapsed body mounted without explicit forceMount', async () => {
    const open = ref(false);
    const Host = defineComponent({
      setup() {
        provide(FORM_PANE_FORCE_MOUNT_KEY, true);
        return () =>
          h(
            ChoyCollapsible as any,
            {
              open: open.value,
              title: 'Rules',
              'onUpdate:open': (v: boolean) => {
                open.value = v;
              },
            },
            {
              default: () => h('div', { 'data-testid': 'body' }, 'Body'),
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    expect(open.value).toBe(false);
    expect(mounted.q('[data-testid=body]')).not.toBeNull();
    const bodyShell = mounted.q('[data-testid=choy-collapsible-body]') as HTMLElement;
    expect(bodyShell.hasAttribute('inert')).toBe(true);
    expect(bodyShell.getAttribute('aria-hidden')).toBe('true');
    mounted.unmount();
  });

  test('Form force-mounted body drops inert and aria-hidden when opened', async () => {
    const Host = defineComponent({
      setup() {
        provide(FORM_PANE_FORCE_MOUNT_KEY, true);
        return () =>
          h(
            ChoyCollapsible as any,
            {
              open: true,
              title: 'Rules',
            },
            {
              default: () =>
                h('button', { 'data-testid': 'field' }, 'Field'),
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    const bodyShell = mounted.q('[data-testid=choy-collapsible-body]') as HTMLElement;
    expect(bodyShell.hasAttribute('inert')).toBe(false);
    expect(bodyShell.getAttribute('aria-hidden')).toBeNull();
    mounted.unmount();
  });

  test('Form force-mounted body clears inert after trigger opens it', async () => {
    const open = ref(false);
    const Host = defineComponent({
      setup() {
        provide(FORM_PANE_FORCE_MOUNT_KEY, true);
        return () =>
          h(
            ChoyCollapsible as any,
            {
              open: open.value,
              title: 'Rules',
              'onUpdate:open': (v: boolean) => {
                open.value = v;
              },
            },
            {
              default: () => h('button', { 'data-testid': 'field' }, 'Field'),
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    const closedShell = mounted.q('[data-testid=choy-collapsible-body]') as HTMLElement;
    expect(closedShell.hasAttribute('inert')).toBe(true);
    (mounted.q('[data-testid=choy-collapsible-trigger]') as HTMLElement).click();
    await nextTick();
    await flushPromises();
    expect(open.value).toBe(true);
    const openShell = mounted.q('[data-testid=choy-collapsible-body]') as HTMLElement;
    expect(openShell.hasAttribute('inert')).toBe(false);
    expect(openShell.getAttribute('aria-hidden')).toBeNull();
    mounted.unmount();
  });

  test('non-Form host still lazy-mounts collapsed body', async () => {
    const open = ref(false);
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyCollapsible as any,
            {
              open: open.value,
              title: 'Rules',
              'onUpdate:open': (v: boolean) => {
                open.value = v;
              },
            },
            {
              default: () => h('div', { 'data-testid': 'body' }, 'Body'),
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    expect(mounted.q('[data-testid=body]')).toBeNull();
    mounted.unmount();
  });

  test('explicit forceMount false opts out of Form collapsed eager mount', async () => {
    const open = ref(false);
    const Host = defineComponent({
      setup() {
        provide(FORM_PANE_FORCE_MOUNT_KEY, true);
        return () =>
          h(
            ChoyCollapsible as any,
            {
              open: open.value,
              title: 'Rules',
              forceMount: false,
              'onUpdate:open': (v: boolean) => {
                open.value = v;
              },
            },
            {
              default: () => h('div', { 'data-testid': 'body' }, 'Body'),
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    expect(mounted.q('[data-testid=body]')).toBeNull();
    mounted.unmount();
  });
});
