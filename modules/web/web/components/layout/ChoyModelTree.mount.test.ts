// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/web/web/stores/registry';
import ChoyModelTree from './ChoyModelTree.vue';

describe('ChoyModelTree mount', () => {
  let restoreFactory: (() => void) | undefined;

  afterEach(() => {
    restoreFactory?.();
    restoreFactory = undefined;
  });

  test('loads parent-null roots and prepends All', async () => {
    const Search = fnRecorder(async (condition: any) => {
      const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
      if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
        return [{ Id: 'root', Name: 'Root', ParentId: null, Sequence: 1 }];
      }
      return [];
    });
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search,
    }));

    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        showAll: true,
        allLabel: 'All',
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('All');
    expect(mounted.text()).toContain('Root');
    expect(mounted.q('.choy-tree')?.getAttribute('data-density')).toBe('nav');
    expect(Search.calls.length).toBeGreaterThan(0);
    mounted.unmount();
  });

  test('hasKey is true for All and existing records, false for missing ids', async () => {
    const Search = fnRecorder(async (condition: any) => {
      const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
      if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
        return [{ Id: 'root', Name: 'Root', ParentId: null }];
      }
      if (Array.isArray(leaf) && leaf[0] === 'Id' && leaf[1] === '=' && leaf[2] === 'root') {
        return [{ Id: 'root', Name: 'Root', ParentId: null }];
      }
      return [];
    });
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search,
    }));

    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        showAll: true,
        allLabel: 'All',
      },
    });
    await flushPromises();
    const exposed = mounted.root as { hasKey?: (id: string) => Promise<boolean> };
    expect(await exposed.hasKey?.('all')).toBe(true);
    expect(await exposed.hasKey?.('root')).toBe(true);
    expect(await exposed.hasKey?.('missing')).toBe(false);
    mounted.unmount();
  });
});
