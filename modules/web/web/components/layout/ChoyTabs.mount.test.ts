// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, provide, ref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { FORM_PANE_FORCE_MOUNT_KEY } from '@/web/web/composables/formPaneForceMount';
import ChoyTab from './ChoyTab.vue';
import ChoyTabs from './ChoyTabs.vue';

describe('ChoyTabs mount', () => {
  test('non-Form host still lazy-mounts inactive tabs', async () => {
    const selected = ref('a');
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyTabs as any,
            {
              modelValue: selected.value,
              'onUpdate:modelValue': (value: string) => {
                selected.value = value;
              },
              defaultValue: 'a',
            },
            {
              default: () => [
                h(ChoyTab, { value: 'a', label: 'Alpha' }, { default: () => 'PANEL-A' }),
                h(ChoyTab, { value: 'b', label: 'Beta' }, { default: () => 'PANEL-B' }),
              ],
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('PANEL-A');
    expect(mounted.text()).not.toContain('PANEL-B');
    selected.value = 'b';
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('PANEL-B');
    expect(mounted.text()).not.toContain('PANEL-A');
    mounted.unmount();
  });

  test('standalone ChoyTab still renders its slot without a tabs host', async () => {
    const mounted = mountApp(ChoyTab as any, {
      props: { value: 'solo', label: 'Solo' },
      slots: { default: () => 'ALONE' },
    });
    await flushPromises();
    expect(mounted.text()).toContain('ALONE');
    mounted.unmount();
  });

  test('Form pane context force-mounts inactive tabs without an explicit prop', async () => {
    const selected = ref('a');
    const Host = defineComponent({
      setup() {
        provide(FORM_PANE_FORCE_MOUNT_KEY, true);
        return () =>
          h(
            ChoyTabs as any,
            {
              modelValue: selected.value,
              'onUpdate:modelValue': (value: string) => {
                selected.value = value;
              },
              defaultValue: 'a',
            },
            {
              default: () => [
                h(ChoyTab, { value: 'a', label: 'Alpha' }, { default: () => 'PANEL-A' }),
                h(ChoyTab, { value: 'b', label: 'Beta' }, { default: () => 'PANEL-B' }),
              ],
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('PANEL-A');
    expect(mounted.text()).toContain('PANEL-B');
    const inactive = mounted
      .qa('[data-anchor="choy.tab"]')
      .find(el => String(el.className || '').split(/\s+/).includes('hidden'));
    expect(inactive).toBeTruthy();
    expect(inactive?.getAttribute('data-force-mount')).toBe('true');
    mounted.unmount();
  });

  test('explicit forceMount false opts out of Form pane eager mount', async () => {
    const selected = ref('a');
    const Host = defineComponent({
      setup() {
        provide(FORM_PANE_FORCE_MOUNT_KEY, true);
        return () =>
          h(
            ChoyTabs as any,
            {
              modelValue: selected.value,
              'onUpdate:modelValue': (value: string) => {
                selected.value = value;
              },
              defaultValue: 'a',
            },
            {
              default: () => [
                h(ChoyTab, { value: 'a', label: 'Alpha' }, { default: () => 'PANEL-A' }),
                h(
                  ChoyTab,
                  { value: 'b', label: 'Beta', forceMount: false },
                  { default: () => 'PANEL-B' },
                ),
              ],
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('PANEL-A');
    expect(mounted.text()).not.toContain('PANEL-B');
    mounted.unmount();
  });

  test('dispatches resize when forceMount turns on for the active pane', async () => {
    const selected = ref('a');
    const force = ref(false);
    let resizeCount = 0;
    const prevDispatch = window.dispatchEvent;
    window.dispatchEvent = ((event: { type?: string }) => {
      if (event?.type === 'resize') {
        resizeCount += 1;
      }
      return true;
    }) as typeof window.dispatchEvent;
    try {
      const Host = defineComponent({
        setup() {
          return () =>
            h(
              ChoyTabs as any,
              {
                modelValue: selected.value,
                'onUpdate:modelValue': (value: string) => {
                  selected.value = value;
                },
                defaultValue: 'a',
              },
              {
                default: () => [
                  h(
                    ChoyTab,
                    { value: 'a', label: 'Alpha', forceMount: force.value },
                    { default: () => 'PANEL-A' },
                  ),
                  h(ChoyTab, { value: 'b', label: 'Beta' }, { default: () => 'PANEL-B' }),
                ],
              },
            );
        },
      });
      const mounted = mountApp(Host as any);
      await flushPromises();
      await nextTick();
      const before = resizeCount;
      force.value = true;
      await flushPromises();
      await nextTick();
      await Promise.resolve();
      expect(resizeCount).toBeGreaterThan(before);
      mounted.unmount();
    } finally {
      window.dispatchEvent = prevDispatch;
    }
  });

  test('skips resize dispatch when window.dispatchEvent is missing', async () => {
    const selected = ref('a');
    const force = ref(false);
    const prevDispatch = window.dispatchEvent;
    delete (window as { dispatchEvent?: unknown }).dispatchEvent;
    try {
      const Host = defineComponent({
        setup() {
          return () =>
            h(
              ChoyTabs as any,
              {
                modelValue: selected.value,
                'onUpdate:modelValue': (value: string) => {
                  selected.value = value;
                },
                defaultValue: 'a',
              },
              {
                default: () => [
                  h(
                    ChoyTab,
                    { value: 'a', label: 'Alpha', forceMount: force.value },
                    { default: () => 'PANEL-A' },
                  ),
                ],
              },
            );
        },
      });
      const mounted = mountApp(Host as any);
      await flushPromises();
      await nextTick();
      force.value = true;
      await flushPromises();
      await nextTick();
      await Promise.resolve();
      expect(mounted.text()).toContain('PANEL-A');
      mounted.unmount();
    } finally {
      window.dispatchEvent = prevDispatch;
    }
  });

  test('forceMount keeps inactive pane content mounted but hidden', async () => {
    const selected = ref('a');
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyTabs as any,
            {
              modelValue: selected.value,
              'onUpdate:modelValue': (value: string) => {
                selected.value = value;
              },
              defaultValue: 'a',
            },
            {
              default: () => [
                h(ChoyTab, { value: 'a', label: 'Alpha', forceMount: true }, { default: () => 'PANEL-A' }),
                h(ChoyTab, { value: 'b', label: 'Beta', forceMount: true }, { default: () => 'PANEL-B' }),
              ],
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('PANEL-A');
    expect(mounted.text()).toContain('PANEL-B');
    const panes = mounted.qa('[data-anchor="choy.tab"]');
    const inactive = panes.find(el => String(el.className || '').split(/\s+/).includes('hidden'));
    expect(inactive).toBeTruthy();
    expect(inactive?.textContent || '').toContain('PANEL-B');
    mounted.unmount();
  });

  test('equalPaneHeight keeps inactive forceMount panes invisible instead of display-hidden', async () => {
    const selected = ref('a');
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyTabs as any,
            {
              modelValue: selected.value,
              'onUpdate:modelValue': (value: string) => {
                selected.value = value;
              },
              defaultValue: 'a',
              equalPaneHeight: true,
            },
            {
              default: () => [
                h(ChoyTab, { value: 'a', label: 'Alpha', forceMount: true }, { default: () => 'PANEL-A' }),
                h(ChoyTab, { value: 'b', label: 'Beta', forceMount: true }, { default: () => 'PANEL-B' }),
              ],
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    const root = mounted.qa('.choy-tabs')[0] as HTMLElement | undefined;
    expect(root?.getAttribute('data-equal-pane-height')).toBe('true');
    const panes = mounted.qa('[data-anchor="choy.tab"]');
    const inactive = panes.find(el => String(el.className || '').split(/\s+/).includes('invisible'));
    expect(inactive).toBeTruthy();
    expect(String(inactive?.className || '').split(/\s+/).includes('hidden')).toBe(false);
    expect(inactive?.getAttribute('data-force-mount')).toBe('true');
    expect(inactive?.textContent || '').toContain('PANEL-B');
    mounted.unmount();
  });

  test('uncontrolled ChoyTabs still renders the default panel', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyTabs as any,
            { defaultValue: 'a' },
            {
              default: () => [
                h(ChoyTab, { value: 'a', label: 'Alpha' }, { default: () => 'PANEL-A' }),
                h(ChoyTab, { value: 'b', label: 'Beta' }, { default: () => 'PANEL-B' }),
              ],
            },
          );
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    expect(mounted.text()).toContain('PANEL-A');
    expect(mounted.text()).not.toContain('PANEL-B');
    mounted.unmount();
  });

  test('defaults to the line notebook variant', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyTabs as any, { defaultValue: 'a' }, {
            default: () => [
              h(ChoyTab, { value: 'a', label: 'Alpha' }, { default: () => 'PANEL-A' }),
              h(ChoyTab, { value: 'b', label: 'Beta' }, { default: () => 'PANEL-B' }),
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    const root = mounted.q('[data-anchor="choy.tabs"]') as HTMLElement | null;
    expect(root?.getAttribute('data-variant')).toBe('line');
    expect(root?.className || '').toContain('choy-tabs');
    const list = mounted.q('[data-slot=tabs-list]') as HTMLElement | null;
    expect(list?.className || '').toContain('choy-tabs__list--line');
    const triggers = mounted.qa('[data-slot=tabs-trigger]') as HTMLElement[];
    expect(triggers.length).toBeGreaterThan(0);
    expect(triggers.every((el) => (el.className || '').includes('choy-tabs__trigger--line'))).toBe(true);
    mounted.unmount();
  });

  test('pill variant keeps the muted kit list chrome', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(ChoyTabs as any, { defaultValue: 'a', variant: 'pill' }, {
            default: () => [
              h(ChoyTab, { value: 'a', label: 'Alpha' }, { default: () => 'PANEL-A' }),
            ],
          });
      },
    });
    const mounted = mountApp(Host as any);
    await flushPromises();
    await nextTick();
    expect(mounted.q('[data-anchor="choy.tabs"]')?.getAttribute('data-variant')).toBe('pill');
    const list = mounted.q('[data-slot=tabs-list]') as HTMLElement | null;
    expect(list?.className || '').toContain('bg-muted');
    mounted.unmount();
  });
});
