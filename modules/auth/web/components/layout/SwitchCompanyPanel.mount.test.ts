// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyAction, ChoyButton, ChoyCheckbox, ChoyInput } from '@/web';
import SwitchCompanyPanel from './SwitchCompanyPanel.vue';

test('SwitchCompanyPanel: company name switches current company and checkbox only toggles enabled set', async () => {
  const events: string[] = [];
  const stubTargets = [ChoyAction, ChoyButton, ChoyInput] as any[];
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
      stubSfc(Comp, {
        name: Comp.name || 'Stub',
        setup(_: unknown, { slots }: any) {
          return () => h('div', slots.default?.());
        },
      });
    }
    stubSfc(ChoyCheckbox, {
      name: 'ChoyCheckbox',
      props: ['modelValue'],
      emits: ['update:modelValue'],
      setup(props: any, { emit, attrs }: any) {
        return () =>
          h('button', {
            type: 'button',
            'data-testid': attrs['data-testid'],
            onClick: () => emit('update:modelValue', props.modelValue !== true),
          });
      },
    });
    mounted = mountApp(SwitchCompanyPanel as any, {
      props: {
        selectAllState: false,
        allowedCount: 2,
        activeCompanyId: 'c1',
        dirty: false,
        entries: [
          { id: 'c1', level: 0, name: 'Main', checked: true, toggleDisabled: true },
          { id: 'c2', level: 0, name: 'Child', checked: false, toggleDisabled: false },
        ],
      },
      on: {
        onLoginto: (id: string) => events.push(`loginto:${id}`),
        onToggleBranch: (id: string) => events.push(`toggle:${id}`),
      },
    });
    const items = mounted.qa('[data-testid=company-switch-item]');
    expect(items.length).toBe(2);
    mounted.qa('[data-testid=company-switch-loginto]')[1]?.dispatchEvent(new Event('click', { bubbles: true }));
    mounted.qa('[data-testid=company-switch-toggle]')[1]?.dispatchEvent(new Event('click', { bubbles: true }));
    expect(events).toEqual(['loginto:c2', 'toggle:c2']);
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyCheckbox);
    for (const Comp of stubTargets) restoreSfc(Comp);
  }
});

test('SwitchCompanyPanel: search field exposes id and name', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = mountApp(SwitchCompanyPanel as any, {
      props: {
        selectAllState: false,
        allowedCount: 1,
        activeCompanyId: 'c1',
        dirty: false,
        entries: [{ id: 'c1', level: 0, name: 'Main', checked: true, toggleDisabled: true }],
      },
    });
    const input = mounted.q('[data-testid=company-switch-search]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input?.id).toBe('company-switch-search');
    expect(input?.getAttribute('name')).toBe('company-switch-search');
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
  }
});
