// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import ChoyButton from './ChoyButton.vue';
import Button from '../vendor/ui/button/Button.vue';

describe('ChoyButton mount', () => {
  test('forwards data-testid and aria-label to the native button', async () => {
    const w = mountApp(ChoyButton as any, {
      props: {
        'data-testid': 'company-switch-trigger',
        'aria-label': 'Switch company',
        'aria-expanded': 'false',
      },
      slots: { default: () => 'Acme' },
    });
    try {
      await flushPromises();

      const btn = w.q('[data-testid="company-switch-trigger"]') as HTMLButtonElement | null;
      expect(btn).not.toBeNull();
      expect(btn?.tagName.toLowerCase()).toBe('button');
      expect(btn?.getAttribute('aria-label')).toBe('Switch company');
      expect(btn?.getAttribute('aria-expanded')).toBe('false');
      expect(btn?.getAttribute('data-anchor')).toBe('choy.button');
      expect((btn?.textContent || '').trim()).toBe('Acme');
    } finally {
      w.unmount();
    }
  });

  test('keeps framework data-anchor when attrs also pass data-anchor', async () => {
    const w = mountApp(ChoyButton as any, {
      props: {
        'data-testid': 'anchor-stability',
        'data-anchor': 'caller.override',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();

      const btn = w.q('[data-testid="anchor-stability"]') as HTMLButtonElement | null;
      expect(btn).not.toBeNull();
      expect(btn?.getAttribute('data-anchor')).toBe('choy.button');
    } finally {
      w.unmount();
    }
  });

  test('handleClick re-emits click to parent listeners', async () => {
    let clicks = 0;
    const w = mountApp(ChoyButton as any, {
      props: { 'data-testid': 'click-forward' },
      on: {
        onClick: () => {
          clicks += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      // Cover handleClick itself (Codecov); parent @click receives the re-emitted event.
      // DOM click is unreliable in the FE-unit harness for SFC @click wiring.
      const handleClick = w.setupState()?.handleClick as ((e: Event) => void) | undefined;
      expect(typeof handleClick).toBe('function');
      handleClick?.(new Event('click'));
      await flushPromises();
      expect(clicks).toBe(1);
    } finally {
      w.unmount();
    }
  });

  test('handleClick suppresses emit when disabled', async () => {
    let clicks = 0;
    const w = mountApp(ChoyButton as any, {
      props: {
        'data-testid': 'click-disabled',
        disabled: true,
        as: 'a',
        href: '#nav',
      },
      on: {
        onClick: () => {
          clicks += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const host = w.q('[data-testid="click-disabled"]') as HTMLElement | null;
      expect(host).not.toBeNull();
      expect(host?.getAttribute('aria-disabled')).toBe('true');
      expect(host?.getAttribute('tabindex')).toBe('-1');
      expect(host?.getAttribute('href')).toBeNull();
      // disabled: Tailwind variants do not match non-button hosts; classes are explicit.
      expect(host?.classList.contains('pointer-events-none')).toBe(true);
      expect(host?.classList.contains('opacity-50')).toBe(true);
      const handleClick = w.setupState()?.handleClick as ((e: Event) => void) | undefined;
      expect(typeof handleClick).toBe('function');
      const event = new Event('click', { cancelable: true, bubbles: true });
      let stopped = false;
      const origStop = event.stopPropagation.bind(event);
      event.stopPropagation = () => {
        stopped = true;
        origStop();
      };
      handleClick?.(event);
      await flushPromises();
      expect(clicks).toBe(0);
      expect(event.defaultPrevented).toBe(true);
      expect(stopped).toBe(true);
    } finally {
      w.unmount();
    }
  });

  test('disabled handleClick tolerates non-Event payload', async () => {
    const w = mountApp(ChoyButton as any, {
      props: { 'data-testid': 'click-disabled-payload', disabled: true, as: 'a' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const handleClick = w.setupState()?.handleClick as ((e?: unknown) => void) | undefined;
      expect(typeof handleClick).toBe('function');
      expect(() => handleClick?.(undefined)).not.toThrow();
      expect(() => handleClick?.({})).not.toThrow();
      expect(() => handleClick?.('click')).not.toThrow();
    } finally {
      w.unmount();
    }
  });

  test('outline keeps a visible border class without border-0', async () => {
    const w = mountApp(ChoyButton as any, {
      props: { variant: 'outline', 'data-testid': 'outline-btn' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const cls = (w.q('[data-testid="outline-btn"]') as HTMLButtonElement | null)?.className || '';
      expect(cls).toContain('border-input');
      expect(` ${cls} `.includes(' border-0 ')).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('outline-primary uses theme primary border and text', async () => {
    const w = mountApp(ChoyButton as any, {
      props: { variant: 'outline-primary', 'data-testid': 'outline-primary-btn' },
      slots: { default: () => 'Edit' },
    });
    try {
      await flushPromises();
      const cls = (w.q('[data-testid="outline-primary-btn"]') as HTMLButtonElement | null)?.className || '';
      expect(cls).toContain('border-primary');
      expect(cls).toContain('text-primary');
      expect(` ${cls} `.includes(' border-0 ')).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('outline-brand keeps input border with brand hover', async () => {
    const w = mountApp(ChoyButton as any, {
      props: { variant: 'outline-brand', 'data-testid': 'outline-brand-btn' },
      slots: { default: () => 'Activate' },
    });
    try {
      await flushPromises();
      const cls = (w.q('[data-testid="outline-brand-btn"]') as HTMLButtonElement | null)?.className || '';
      expect(cls).toContain('border-input');
      expect(cls).toContain('hover:bg-primary/10');
      expect(cls).toContain('hover:text-primary');
      expect(cls).not.toContain('border-primary');
      expect(` ${cls} `.includes(' border-0 ')).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('soft-primary is borderless primary text (fill only on hover)', async () => {
    const w = mountApp(ChoyButton as any, {
      props: { variant: 'soft-primary', 'data-testid': 'soft-primary-btn' },
      slots: { default: () => 'New' },
    });
    try {
      await flushPromises();
      const cls = (w.q('[data-testid="soft-primary-btn"]') as HTMLButtonElement | null)?.className || '';
      expect(cls).toContain('text-primary');
      expect(cls).toContain('hover:bg-primary/10');
      expect(` ${cls} `.includes(' bg-primary/10 ')).toBe(false);
      expect(cls).not.toContain('border-primary');
    } finally {
      w.unmount();
    }
  });

  test('soft-destructive is borderless danger text (fill only on hover)', async () => {
    const w = mountApp(ChoyButton as any, {
      props: { variant: 'soft-destructive', 'data-testid': 'soft-destructive-btn' },
      slots: { default: () => 'Delete' },
    });
    try {
      await flushPromises();
      const cls = (w.q('[data-testid="soft-destructive-btn"]') as HTMLButtonElement | null)?.className || '';
      expect(cls).toContain('text-destructive');
      expect(cls).toContain('hover:bg-destructive/10');
      expect(` ${cls} `.includes(' bg-destructive/10 ')).toBe(false);
      // Soft variant stays borderless; kit may still list aria-invalid:border-destructive.
      expect(cls.split(/\s+/).includes('border-destructive')).toBe(false);
    } finally {
      w.unmount();
    }
  });
});

describe('Button host click guard', () => {
  test('enabled non-button host re-emits click', async () => {
    let clicks = 0;
    const w = mountApp(Button as any, {
      props: { 'data-testid': 'link-enabled', as: 'a', href: '#nav' },
      on: {
        onClick: () => {
          clicks += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const host = w.q('[data-testid="link-enabled"]') as HTMLElement | null;
      expect(host?.getAttribute('href')).toBe('#nav');
      expect(host?.classList.contains('pointer-events-none')).toBe(false);
      expect(host?.classList.contains('opacity-50')).toBe(false);
      const handleClick = w.setupState()?.handleClick as ((e: Event) => void) | undefined;
      expect(typeof handleClick).toBe('function');
      const event = new Event('click', { cancelable: true, bubbles: true });
      let stopped = false;
      const origStop = event.stopPropagation.bind(event);
      event.stopPropagation = () => {
        stopped = true;
        origStop();
      };
      handleClick?.(event);
      await flushPromises();
      expect(clicks).toBe(1);
      expect(event.defaultPrevented).toBe(false);
      expect(stopped).toBe(false);
    } finally {
      w.unmount();
    }
  });

  test('enabled blank-target host gets noopener when rel is absent', async () => {
    const w = mountApp(Button as any, {
      props: {
        'data-testid': 'link-blank',
        as: 'a',
        href: 'https://example.com',
        target: '_blank',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const host = w.q('[data-testid="link-blank"]') as HTMLElement | null;
      expect(host?.getAttribute('target')).toBe('_blank');
      expect(host?.getAttribute('rel')).toBe('noopener noreferrer');
    } finally {
      w.unmount();
    }
  });

  test('enabled blank-target host keeps an explicit noopener rel', async () => {
    const w = mountApp(Button as any, {
      props: {
        'data-testid': 'link-blank-rel',
        as: 'a',
        href: 'https://example.com',
        target: '_blank',
        rel: 'noopener',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const host = w.q('[data-testid="link-blank-rel"]') as HTMLElement | null;
      expect(host?.getAttribute('rel')).toBe('noopener');
    } finally {
      w.unmount();
    }
  });

  test('enabled blank-target host merges noopener into other rel tokens', async () => {
    const w = mountApp(Button as any, {
      props: {
        'data-testid': 'link-blank-nofollow',
        as: 'a',
        href: 'https://example.com',
        target: '_blank',
        rel: 'nofollow',
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const host = w.q('[data-testid="link-blank-nofollow"]') as HTMLElement | null;
      expect(host?.getAttribute('rel')).toBe('nofollow noopener');
    } finally {
      w.unmount();
    }
  });

  test('disabled non-button host prevents default without emitting', async () => {
    let clicks = 0;
    const w = mountApp(Button as any, {
      props: {
        'data-testid': 'link-disabled',
        disabled: true,
        as: 'a',
        href: '#nav',
        to: '/elsewhere',
        target: '_blank',
        rel: 'noopener',
      },
      on: {
        onClick: () => {
          clicks += 1;
        },
      },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const host = w.q('[data-testid="link-disabled"]') as HTMLElement | null;
      expect(host?.getAttribute('aria-disabled')).toBe('true');
      expect(host?.getAttribute('tabindex')).toBe('-1');
      expect(host?.getAttribute('href')).toBeNull();
      expect(host?.getAttribute('to')).toBeNull();
      expect(host?.getAttribute('target')).toBeNull();
      expect(host?.getAttribute('rel')).toBeNull();
      expect(host?.classList.contains('pointer-events-none')).toBe(true);
      expect(host?.classList.contains('opacity-50')).toBe(true);
      const handleClick = w.setupState()?.handleClick as ((e: Event) => void) | undefined;
      expect(typeof handleClick).toBe('function');
      const event = new Event('click', { cancelable: true, bubbles: true });
      let stopped = false;
      const origStop = event.stopPropagation.bind(event);
      event.stopPropagation = () => {
        stopped = true;
        origStop();
      };
      handleClick?.(event);
      await flushPromises();
      expect(clicks).toBe(0);
      expect(event.defaultPrevented).toBe(true);
      expect(stopped).toBe(true);
    } finally {
      w.unmount();
    }
  });

  test('disabled handleClick tolerates non-Event payload', async () => {
    const w = mountApp(Button as any, {
      props: { 'data-testid': 'link-disabled-payload', disabled: true, as: 'a' },
      slots: { default: () => 'Go' },
    });
    try {
      await flushPromises();
      const handleClick = w.setupState()?.handleClick as ((e?: unknown) => void) | undefined;
      expect(typeof handleClick).toBe('function');
      expect(() => handleClick?.(undefined)).not.toThrow();
      expect(() => handleClick?.({})).not.toThrow();
      expect(() => handleClick?.('click')).not.toThrow();
    } finally {
      w.unmount();
    }
  });
});
