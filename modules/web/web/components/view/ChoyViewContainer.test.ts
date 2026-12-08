// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Comment, Text, h } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyViewContainer from './ChoyViewContainer.vue';

describe('ChoyViewContainer', () => {
  test('renders header/body/footer regions and default gap-3', async () => {
    const mounted = mountApp(ChoyViewContainer as any, {
      slots: {
        header: () => h('div', { 'data-testid': 'hdr' }, 'H'),
        default: () => h('div', { 'data-testid': 'body' }, 'B'),
        footer: () => h('div', { 'data-testid': 'ftr' }, 'F'),
      },
    });
    await flushPromises();
    const root = mounted.q('[data-slot=view-container]') as HTMLElement | null;
    expect(root).not.toBeNull();
    expect(root?.className || '').toContain('gap-3');
    const header = mounted.q('[data-slot=view-header]') as HTMLElement | null;
    expect(header!.className).toContain('gap-2');
    expect(header!.className).toContain('mx-[var(--choy-view-sheet-gutter)]');
    expect(header?.querySelector('[data-testid=hdr]')?.textContent).toBe('H');
    const body = mounted.q('[data-slot=view-body]') as HTMLElement | null;
    expect(body?.getAttribute('data-anchor')).toBe('choy.view.sheet');
    expect(body!.getAttribute('data-sheet-surface')).toBe('true');
    expect(body!.className).toContain('bg-card');
    expect(body!.className).toContain('rounded-md');
    expect(body!.className).toContain('border-border');
    expect(body!.className).toContain('shadow-xs');
    expect(body!.className).toContain('mx-[var(--choy-view-sheet-gutter)]');
    expect(mounted.q('[data-testid=body]')?.textContent).toBe('B');
    const footer = mounted.q('[data-slot=view-footer]') as HTMLElement | null;
    expect(footer?.querySelector('[data-testid=ftr]')?.textContent).toBe('F');
    mounted.unmount();
  });

  test('sheetSurface=false drops paper chrome and gutter', async () => {
    const mounted = mountApp(ChoyViewContainer as any, {
      props: { sheetSurface: false },
      slots: {
        header: () => h('div', { 'data-testid': 'hdr' }, 'H'),
        default: () => h('div', { 'data-testid': 'body' }, 'B'),
      },
    });
    await flushPromises();
    const header = mounted.q('[data-slot=view-header]') as HTMLElement | null;
    const body = mounted.q('[data-slot=view-body]') as HTMLElement | null;
    expect(body!.getAttribute('data-sheet-surface')).toBe('false');
    expect(body!.className.includes('bg-card')).toBe(false);
    expect(body!.className).not.toContain('mx-[var(--choy-view-sheet-gutter)]');
    expect(header!.className).not.toContain('mx-[var(--choy-view-sheet-gutter)]');
    mounted.unmount();
  });

  test('skips default gap when class already sets a full gap utility', async () => {
    const withGap = mountApp(ChoyViewContainer as any, {
      props: { class: 'gap-6' },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    expect(withGap.q('[data-slot=view-container]')?.className || '').toContain('gap-6');
    expect(withGap.q('[data-slot=view-container]')?.className || '').not.toContain('gap-3');
    withGap.unmount();

    const axisOnly = mountApp(ChoyViewContainer as any, {
      props: { class: 'gap-x-4' },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    // Axis-specific gap must not suppress the container default.
    expect(axisOnly.q('[data-slot=view-container]')?.className || '').toContain('gap-3');
    axisOnly.unmount();

    function rootClass(mounted: ReturnType<typeof mountApp>): string {
      const root = mounted.q('[data-slot=view-container]') as HTMLElement | null;
      expect(root).not.toBeNull();
      return root!.className || '';
    }

    const responsive = mountApp(ChoyViewContainer as any, {
      props: { class: 'md:gap-8' },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    expect(rootClass(responsive)).toContain('md:gap-8');
    expect(rootClass(responsive)).not.toContain('gap-3');
    responsive.unmount();

    const fromArray = mountApp(ChoyViewContainer as any, {
      props: { class: ['px-2', 'gap-4'] },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    expect(rootClass(fromArray)).toContain('gap-4');
    expect(rootClass(fromArray)).not.toContain('gap-3');
    fromArray.unmount();

    const fromObject = mountApp(ChoyViewContainer as any, {
      props: { class: { 'gap-5': true, 'gap-x-2': true } },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    expect(rootClass(fromObject)).toContain('gap-5');
    expect(rootClass(fromObject)).not.toContain('gap-3');
    fromObject.unmount();

    const numeric = mountApp(ChoyViewContainer as any, {
      props: { class: 1 as any },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    expect(rootClass(numeric)).toContain('gap-3');
    numeric.unmount();
  });

  test('scrollRegions=body+footer wraps sheet and footer in one scroller', async () => {
    const mounted = mountApp(ChoyViewContainer as any, {
      props: { scrollRegions: 'body+footer', class: 'gap-2' },
      slots: {
        header: () => h('div', { 'data-testid': 'hdr' }, 'H'),
        default: () => h('div', { 'data-testid': 'body' }, 'B'),
        footer: () => h('div', { 'data-testid': 'ftr' }, 'F'),
      },
    });
    await flushPromises();
    const scroll = mounted.q('[data-slot=view-scroll]') as HTMLElement | null;
    expect(scroll).not.toBeNull();
    expect(scroll!.className).toContain('overflow-y-auto');
    expect(scroll!.className).toContain('gap-2');
    const body = mounted.q('[data-slot=view-body]') as HTMLElement | null;
    expect(body!.className).toContain('shrink-0');
    expect(body!.className.split(/\s+/)).not.toContain('flex-1');
    expect(body!.className).not.toContain('overflow-hidden');
    expect(body!.parentElement).toBe(scroll);
    const footer = mounted.q('[data-slot=view-footer]') as HTMLElement | null;
    expect(footer).not.toBeNull();
    expect(footer!.className).toContain('mx-[var(--choy-view-sheet-gutter)]');
    expect(footer!.parentElement).toBe(scroll);
    expect(footer!.querySelector('[data-testid=ftr]')?.textContent).toBe('F');
    mounted.unmount();
  });

  test('default scrollRegions=body keeps footer outside the sheet scroller', async () => {
    const mounted = mountApp(ChoyViewContainer as any, {
      slots: {
        default: () => h('div', { 'data-testid': 'body' }, 'B'),
        footer: () => h('div', { 'data-testid': 'ftr' }, 'F'),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-slot=view-scroll]')).toBeNull();
    const body = mounted.q('[data-slot=view-body]') as HTMLElement | null;
    expect(body!.className).toContain('flex-1');
    expect(body!.className).toContain('overflow-hidden');
    const footer = mounted.q('[data-slot=view-footer]') as HTMLElement | null;
    expect(footer).not.toBeNull();
    expect(footer!.parentElement).toBe(body!.parentElement);
    expect(footer!.parentElement).not.toBe(body);
    mounted.unmount();
  });

  test('body+footer without footer still wraps only the sheet in the scroller', async () => {
    const mounted = mountApp(ChoyViewContainer as any, {
      props: { scrollRegions: 'body+footer', sheetSurface: false, class: ['gap-x-2', false, null, ''] as any },
      slots: {
        header: () => h('div', { 'data-testid': 'hdr' }, 'H'),
        default: () => h('div', { 'data-testid': 'body' }, 'B'),
      },
    });
    await flushPromises();
    const scroll = mounted.q('[data-slot=view-scroll]') as HTMLElement | null;
    expect(scroll).not.toBeNull();
    expect(scroll!.className).toContain('gap-3');
    expect(mounted.q('[data-slot=view-footer]')).toBeNull();
    expect(mounted.q('[data-slot=view-body]')!.parentElement).toBe(scroll);
    expect(mounted.q('[data-slot=view-header]')!.className).not.toContain(
      'mx-[var(--choy-view-sheet-gutter)]',
    );
    mounted.unmount();
  });

  test('body+footer prefers important/nested gap tokens for the scroll column', async () => {
    const important = mountApp(ChoyViewContainer as any, {
      props: { scrollRegions: 'body+footer', class: '!gap-8' },
      slots: {
        default: () => h('div', { 'data-testid': 'body' }, 'B'),
        footer: () => h('div', { 'data-testid': 'ftr' }, 'F'),
      },
    });
    await flushPromises();
    expect(important.q('[data-slot=view-scroll]')!.className).toContain('!gap-8');
    expect(important.q('[data-slot=view-container]')!.className).not.toContain('gap-3');
    important.unmount();

    const nested = mountApp(ChoyViewContainer as any, {
      props: {
        scrollRegions: 'body+footer',
        class: [['sm:gap-2', 0 as any, null], { 'gap-x-1': true, 'lg:gap-6': false, 'gap-7': true }] as any,
      },
      slots: { default: () => h('div') },
    });
    await flushPromises();
    // First full gap token wins for the scroll column (sm:gap-2 before gap-7).
    expect(nested.q('[data-slot=view-scroll]')!.className).toContain('sm:gap-2');
    nested.unmount();
  });

  test('omits header/footer wrappers when those slots are empty', async () => {
    const omitted = mountApp(ChoyViewContainer as any, {
      slots: { default: () => h('div', { 'data-testid': 'body' }, 'only') },
    });
    await flushPromises();
    expect(omitted.q('[data-slot=view-header]')).toBeNull();
    expect(omitted.q('[data-slot=view-footer]')).toBeNull();
    expect(omitted.q('[data-testid=body]')?.textContent).toBe('only');
    omitted.unmount();

    // Explicit empty / comment / whitespace slots must not leave blank flex bands.
    const emptyProvided = mountApp(ChoyViewContainer as any, {
      slots: {
        header: () => null,
        footer: () => [h(Comment, 'x'), h(Text, '   ')],
        default: () => h('div', { 'data-testid': 'body' }, 'body'),
      },
    });
    await flushPromises();
    expect(emptyProvided.q('[data-slot=view-header]')).toBeNull();
    expect(emptyProvided.q('[data-slot=view-footer]')).toBeNull();
    expect(emptyProvided.q('[data-testid=body]')?.textContent).toBe('body');
    emptyProvided.unmount();
  });
});
