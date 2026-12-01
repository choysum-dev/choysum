// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyViewActionBar from './ChoyViewActionBar.vue';

describe('ChoyViewActionBar', () => {
  test('split layout hosts primary/secondary trays, center, and trailing', async () => {
    const mounted = mountApp(ChoyViewActionBar as any, {
      props: {
        layout: 'split',
        primaryActionsLabel: 'Pri',
        secondaryActionsLabel: 'Sec',
      },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'sys' }, 'S'),
        'secondary-actions': () => h('button', { 'data-testid': 'usr' }, 'U'),
        center: () => h('input', { 'data-testid': 'center' }),
        'trailing': () => h('button', { 'data-testid': 'right' }, 'R'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=choy-view-action-bar-host]')).not.toBeNull();
    const bar = mounted.q('[data-slot=view-action-bar]') as HTMLElement | null;
    expect(bar?.getAttribute('data-layout')).toBe('split');
    expect(mounted.q('[data-slot=view-action-bar-leading]')).not.toBeNull();
    expect(mounted.q('[data-testid=sys]')?.textContent).toBe('S');
    expect(mounted.q('[data-testid=usr]')?.textContent).toBe('U');
    expect(mounted.q('[data-testid=center]')).not.toBeNull();
    expect(mounted.q('[data-testid=right]')?.textContent).toBe('R');
    expect(mounted.q('[data-slot=search-fit-row]')).not.toBeNull();
    mounted.unmount();
  });

  test('thirds layout keeps the leading column even without action slots', async () => {
    const mounted = mountApp(ChoyViewActionBar as any, {
      props: { layout: 'thirds' },
      slots: {
        center: () => h('span', { 'data-testid': 'mid' }, 'M'),
      },
    });
    await flushPromises();
    const bar = mounted.q('[data-slot=view-action-bar]') as HTMLElement | null;
    expect(bar).not.toBeNull();
    expect(bar!.getAttribute('data-layout')).toBe('thirds');
    const leading = mounted.q('[data-slot=view-action-bar-leading]') as HTMLElement | null;
    expect(leading).not.toBeNull();
    expect(leading!.querySelector('[data-testid=mid]')).toBeNull();
    expect(mounted.q('[data-testid=mid]')?.textContent).toBe('M');
    // Leading is the first toolbar child so center stays in column 2.
    const first = bar!.children[0] as HTMLElement | undefined;
    expect(first).toBeTruthy();
    expect(first!.getAttribute('data-slot')).toBe('view-action-bar-leading');
    expect(first).toBe(leading!);
    mounted.unmount();
  });

  test('thirds layout pads an empty center column when #center is omitted', async () => {
    const mounted = mountApp(ChoyViewActionBar as any, {
      props: { layout: 'thirds' },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'sys' }, 'S'),
        'trailing': () => h('button', { 'data-testid': 'right' }, 'R'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=view-action-bar-center]')).not.toBeNull();
    expect(mounted.q('[data-testid=sys]')?.textContent).toBe('S');
    expect(mounted.q('[data-testid=right]')?.textContent).toBe('R');
    mounted.unmount();

    const split = mountApp(ChoyViewActionBar as any, {
      props: { layout: 'split' },
      slots: {
        'primary-actions': () => h('button', { 'data-testid': 'sys' }, 'S'),
      },
    });
    await flushPromises();
    expect(split.q('[data-slot=view-action-bar-center]')).toBeNull();
    split.unmount();
  });

  test('border-b-0 class drops the hairline padding air', async () => {
    const mounted = mountApp(ChoyViewActionBar as any, {
      props: { class: 'border-b-0' },
    });
    await flushPromises();
    const bar = mounted.q('[data-slot=view-action-bar]') as HTMLElement | null;
    expect(bar?.className || '').toContain('border-b-0');
    // Hairline air (pb-2) is only added when the bottom border is present.
    expect(` ${bar?.className || ''} `).not.toContain(' pb-2 ');
    mounted.unmount();

    const important = mountApp(ChoyViewActionBar as any, {
      props: { class: '!border-b-0' },
    });
    await flushPromises();
    expect(` ${(important.q('[data-slot=view-action-bar]') as HTMLElement)?.className || ''} `).not.toContain(
      ' pb-2 ',
    );
    important.unmount();

    const arbitrary = mountApp(ChoyViewActionBar as any, {
      props: { class: '[border-bottom-width:0px]' },
    });
    await flushPromises();
    expect(` ${(arbitrary.q('[data-slot=view-action-bar]') as HTMLElement)?.className || ''} `).not.toContain(
      ' pb-2 ',
    );
    arbitrary.unmount();

    const fromArray = mountApp(ChoyViewActionBar as any, {
      props: { class: ['px-2', 'border-b-0'] },
    });
    await flushPromises();
    expect(` ${(fromArray.q('[data-slot=view-action-bar]') as HTMLElement)?.className || ''} `).not.toContain(
      ' pb-2 ',
    );
    fromArray.unmount();

    const fromObject = mountApp(ChoyViewActionBar as any, {
      props: { class: { 'border-b-0': true, 'px-2': false } },
    });
    await flushPromises();
    expect(` ${(fromObject.q('[data-slot=view-action-bar]') as HTMLElement)?.className || ''} `).not.toContain(
      ' pb-2 ',
    );
    fromObject.unmount();

    const kept = mountApp(ChoyViewActionBar as any, {
      props: { class: 0 as any },
    });
    await flushPromises();
    expect(` ${(kept.q('[data-slot=view-action-bar]') as HTMLElement)?.className || ''} `).toContain(' pb-2 ');
    kept.unmount();
  });

  test('identity (title + ⋯) precedes actions cluster', async () => {
    const mounted = mountApp(ChoyViewActionBar as any, {
      props: { layout: 'thirds' },
      slots: {
        identity: () => [
          h('h1', { 'data-testid': 'title' }, 'Partners'),
          h('button', { 'data-testid': 'more' }, '⋯'),
        ],
        'primary-actions': () => h('button', { 'data-testid': 'sys' }, 'New'),
      },
    });
    await flushPromises();
    const leading = mounted.q('[data-slot=view-action-bar-leading]') as HTMLElement | null;
    expect(leading).not.toBeNull();
    expect(mounted.q('[data-slot=view-action-bar-identity]')).not.toBeNull();
    expect(mounted.q('[data-slot=view-action-bar-actions]')).not.toBeNull();
    expect(mounted.q('[data-testid=title]')?.textContent).toBe('Partners');
    expect(mounted.q('[data-testid=sys]')?.textContent).toBe('New');
    expect(mounted.q('[data-testid=more]')?.textContent).toBe('⋯');
    // No hairline between identity and actions — ⋮ already marks the boundary.
    expect(mounted.q('[data-testid=view-action-bar-identity-sep]')).toBeNull();
    // Identity → actions stay tight (⋮ then New, not a wide tray gap).
    expect(leading!.className || '').toContain('gap-1');
    // Leading text order: title → ⋯ (identity) → New (actions).
    const text = (leading!.textContent || '').replace(/\s+/g, ' ');
    const titleIdx = text.indexOf('Partners');
    const moreIdx = text.indexOf('⋯');
    const newIdx = text.indexOf('New');
    expect(titleIdx).toBeGreaterThanOrEqual(0);
    expect(moreIdx).toBeGreaterThan(titleIdx);
    expect(newIdx).toBeGreaterThan(moreIdx);
    mounted.unmount();
  });
});
