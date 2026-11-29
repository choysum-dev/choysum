// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, inject, unref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyActionTray from '@/web/web/components/layout/ChoyActionTray.vue';
import { ChoyActionChromeKey, ChoyActionChromeZones } from './choyActionChrome';

describe('choyActionChrome', () => {
  test('zone presets cover primary / secondary / selection / statusbar', () => {
    expect(ChoyActionChromeZones.primary).toEqual({ variant: 'soft-primary', size: 'default' });
    expect(ChoyActionChromeZones.secondary).toEqual({ variant: 'ghost', size: 'default' });
    expect(ChoyActionChromeZones.selection).toEqual({ variant: 'ghost', size: 'default' });
    expect(ChoyActionChromeZones.statusbar).toEqual({ variant: 'outline-brand', size: 'sm' });
  });

  test('ChoyAction resolvedVariant inherits provide chrome and allows override', async () => {
    const inherit = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'inherit' },
      provide: { [ChoyActionChromeKey as any]: ChoyActionChromeZones.primary },
      slots: { default: () => 'New' },
    });
    await flushPromises();
    expect(String(inherit.setupState()?.resolvedVariant)).toBe('soft-primary');
    expect(String(inherit.setupState()?.resolvedSize)).toBe('default');
    inherit.unmount();

    const override = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'override', variant: 'ghost' },
      provide: { [ChoyActionChromeKey as any]: ChoyActionChromeZones.primary },
      slots: { default: () => 'Discard' },
    });
    await flushPromises();
    expect(String(override.setupState()?.resolvedVariant)).toBe('ghost');
    override.unmount();
  });

  test('ChoyAction inherits secondary and selection ghost via provide', async () => {
    for (const zone of ['secondary', 'selection'] as const) {
      const w = mountApp(ChoyAction as any, {
        props: { 'data-testid': 'btn' },
        provide: { [ChoyActionChromeKey as any]: ChoyActionChromeZones[zone] },
        slots: { default: () => 'Go' },
      });
      await flushPromises();
      expect(String(w.setupState()?.resolvedVariant)).toBe('ghost');
      w.unmount();
    }
  });

  test('ActionTray zone provides chrome to nested ChoyAction', async () => {
    const w = mountApp(ChoyActionTray as any, {
      props: { zone: 'primary' },
      slots: {
        default: () =>
          h(ChoyAction as any, { 'data-testid': 'in-tray' }, { default: () => 'New' }),
      },
    });
    await flushPromises();
    expect(w.q('[data-zone=primary]')).not.toBeNull();
    const btn = w.q('[data-testid=in-tray]');
    expect(btn).not.toBeNull();
    w.unmount();
  });

  test('ActionTray explicit chrome prop wins over zone', async () => {
    const seen: { value: { variant?: string; size?: string } | null } = { value: null };
    const Probe = defineComponent({
      setup() {
        seen.value = unref(inject(ChoyActionChromeKey, null)) as typeof seen.value;
        return () => h('span', { 'data-testid': 'chrome-probe' });
      },
    });
    const w = mountApp(ChoyActionTray as any, {
      props: {
        zone: 'primary',
        chrome: { variant: 'ghost', size: 'sm' },
      },
      slots: { default: () => h(Probe) },
    });
    await flushPromises();
    expect(seen.value?.variant).toBe('ghost');
    expect(seen.value?.size).toBe('sm');
    expect(w.q('[data-testid=chrome-probe]')).not.toBeNull();
    w.unmount();
  });

  test('ActionTray without zone or chrome provides null chrome', async () => {
    const seen: { value: { variant?: string; size?: string } | null } = {
      value: { variant: 'ghost', size: 'sm' },
    };
    const Probe = defineComponent({
      setup() {
        seen.value = unref(inject(ChoyActionChromeKey, null)) as typeof seen.value;
        return () => h('span', { 'data-testid': 'chrome-null' });
      },
    });
    const w = mountApp(ChoyActionTray as any, {
      props: { ariaLabel: 'Bare' },
      slots: { default: () => h(Probe) },
    });
    await flushPromises();
    expect(seen.value).toBeNull();
    expect(w.q('[data-testid=chrome-null]')).not.toBeNull();
    w.unmount();
  });

  test('bare nested ActionTray inherits enclosing zone chrome', async () => {
    const seen: { value: { variant?: string; size?: string } | null } = { value: null };
    const Probe = defineComponent({
      setup() {
        seen.value = unref(inject(ChoyActionChromeKey, null)) as typeof seen.value;
        return () => h('span', { 'data-testid': 'chrome-inherit' });
      },
    });
    const w = mountApp(ChoyActionTray as any, {
      props: { zone: 'statusbar' },
      slots: {
        default: () =>
          h(ChoyActionTray as any, { embedded: true }, {
            default: () => h(Probe),
          }),
      },
    });
    await flushPromises();
    expect(seen.value?.variant).toBe('outline-brand');
    expect(seen.value?.size).toBe('sm');
    expect(w.q('[data-testid=chrome-inherit]')).not.toBeNull();
    w.unmount();
  });

  test('nested selection tray marks embedded and overrides zone attr', async () => {
    const w = mountApp(ChoyActionTray as any, {
      props: { zone: 'primary' },
      slots: {
        default: () =>
          h(ChoyActionTray as any, { zone: 'selection', embedded: true }, {
            default: () =>
              h(ChoyAction as any, { 'data-testid': 'sel' }, { default: () => 'Mark' }),
          }),
      },
    });
    await flushPromises();
    const inner = w.q('[data-zone=selection]') as HTMLElement | null;
    expect(inner?.getAttribute('data-embedded')).toBe('true');
    expect(inner?.getAttribute('role')).toBeNull();
    expect(inner?.className || '').toContain('contents');
    expect(w.q('[data-testid=sel]')).not.toBeNull();
    w.unmount();
  });

  test('ChoyAction inherits statusbar outline-brand/sm; destructive override wins', async () => {
    const inherit = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'sb' },
      provide: { [ChoyActionChromeKey as any]: ChoyActionChromeZones.statusbar },
      slots: { default: () => 'Activate' },
    });
    await flushPromises();
    expect(String(inherit.setupState()?.resolvedVariant)).toBe('outline-brand');
    expect(String(inherit.setupState()?.resolvedSize)).toBe('sm');
    inherit.unmount();

    const danger = mountApp(ChoyAction as any, {
      props: { 'data-testid': 'sb-danger', variant: 'outline-destructive' },
      provide: { [ChoyActionChromeKey as any]: ChoyActionChromeZones.statusbar },
      slots: { default: () => 'Deactivate' },
    });
    await flushPromises();
    expect(String(danger.setupState()?.resolvedVariant)).toBe('outline-destructive');
    danger.unmount();
  });
});
