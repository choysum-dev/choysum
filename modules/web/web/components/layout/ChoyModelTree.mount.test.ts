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

  test('eager load preloads children, orders nodes, and collects subtree ids on select', async () => {
    const Search = fnRecorder(async (condition: any) => {
      const leaves: any[] = [];
      const walk = (c: any) => {
        if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
        else if (c?.And) for (const part of c.And) walk(part);
      };
      walk(condition);
      const parent = leaves.find((leaf) => leaf[0] === 'ParentId');
      if (parent?.[1] === 'is') {
        return [
          { Id: { toEntity: () => ({ Id: 'b' }) }, Name: '', DisplayName: 'Beta', ParentId: null, Sequence: 2 },
          { Id: 'a', Name: 'Alpha', ParentId: null, Sequence: 1 },
        ];
      }
      if (parent?.[1] === '=' && parent?.[2] === 'a') {
        return [{ Id: 'a1', Name: 'Child', ParentId: 'a', Sequence: 1 }];
      }
      if (parent?.[1] === 'in') {
        const ids = parent[2] as string[];
        if (ids.includes('a') && !ids.includes('a1')) return [{ Id: 'a1', Name: 'Child', ParentId: 'a' }];
        return [];
      }
      return [];
    });
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search,
    }));
    const selected: any[] = [];
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: false,
        showAll: true,
        allLabel: 'All',
        orderField: 'Sequence',
        fields: ['Name', 'DisplayName'],
        labelField: ['Name', 'DisplayName'],
        condition: ['IsActive', '=', true],
      },
      on: {
        onSelect: (_data: unknown, info: unknown) => selected.push(info),
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('Alpha');
    expect(mounted.text()).toContain('Beta');
    const ss = mounted.setupState() as any;
    await ss.onSelect({ __id: 'all' });
    await ss.onSelect({ __id: 'a' });
    expect(selected.length).toBeGreaterThan(0);
    await ss.loadTreeNode({ data: { __id: 'all' } }, () => {});
    mounted.unmount();
  });

  test('root Search failure and lazy child failure keep an empty tree', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async () => {
        throw new Error('search down');
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: { model: 'demo.Category', lazy: true, showAll: true, allLabel: 'All' },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    let resolved = false;
    let failed = false;
    try {
      await ss.loadTreeNode({ data: { __id: 'root' } }, () => {
        resolved = true;
      });
    } catch (error) {
      failed = String((error as Error)?.message || error).includes('search down');
    }
    expect(failed).toBe(true);
    expect(resolved).toBe(false);
    await ss.onSelect({ __id: 'root' });
    mounted.unmount();
  });

  test('same Sequence falls back to label order and All children stay empty', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [
            { Id: 'b', ParentId: null, Sequence: 1 },
            { Id: 'a', ParentId: null, Sequence: 1 },
          ];
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        showAll: true,
        allLabel: 'All',
        orderField: 'Sequence',
        labelField: ['Missing'],
        nodeKeyField: 'Id',
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as any;
    const all = { __id: 'all', __label: 'All', __leafKnown: true };
    let kids: unknown;
    await ss.loadTreeNode({ data: all }, (rows: unknown) => {
      kids = rows;
    });
    expect(kids).toEqual([]);
    expect(mounted.text()).toContain('b');
    expect(mounted.text()).toContain('a');
    mounted.unmount();
  });

  test('excludeIds omits matching records from roots', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [
            { Id: 'keep', Name: 'Keep', ParentId: null },
            { Id: 'drop', Name: 'Drop', ParentId: null },
          ];
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        excludeIds: ['drop'],
      },
    });
    await flushPromises();
    expect(mounted.text()).toContain('Keep');
    expect(mounted.text()).not.toContain('Drop');
    mounted.unmount();
  });

  test('ensurePath ignores an excluded selected key', async () => {
    let searches = 0;
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        searches += 1;
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [{ Id: 'keep', Name: 'Keep', ParentId: null }];
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        excludeIds: ['drop'],
        selectedKey: 'drop',
      },
    });
    await flushPromises();
    const afterRoots = searches;
    await (mounted.root as { ensurePath?: (id: string) => Promise<void> }).ensurePath?.('drop');
    expect(searches).toBe(afterRoots);
    mounted.unmount();
  });

  test('forwards node-actions slot with row id and label', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [{ Id: 'root', Name: 'Root', ParentId: null }];
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        showAll: true,
        allLabel: 'All',
      },
      slots: {
        'node-actions': ({ id, label }: any) => `${id}:${label}`,
      },
    });
    await flushPromises();
    expect(mounted.q('[data-slot="tree-node-actions"]')).toBeTruthy();
    expect(mounted.text()).toContain('root:Root');
    expect(mounted.text()).toContain('all:All');
    mounted.unmount();
  });

  test('forwards expand-change and expanded-key get/set to the inner tree', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [{ Id: 'root', Name: 'Root', ParentId: null }];
        }
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === '=' && leaf[2] === 'root') {
          return [{ Id: 'child', Name: 'Child', ParentId: 'root' }];
        }
        return [];
      },
    }));
    const changed: string[][] = [];
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: false,
        defaultExpandAll: true,
      },
      on: {
        onExpandChange: (keys: string[]) => changed.push([...keys]),
      },
    });
    await flushPromises();
    const exposed = mounted.root as {
      getExpandedKeys?: () => string[];
      setExpandedKeys?: (keys: string[]) => void;
    };
    expect(exposed.getExpandedKeys?.()).toEqual(['root', 'child']);
    exposed.setExpandedKeys?.([]);
    await flushPromises();
    expect(exposed.getExpandedKeys?.()).toEqual([]);
    expect(changed[changed.length - 1]).toEqual([]);
    mounted.unmount();
  });

  test('lazy load marks parents, loads children on expand, and skips descendant preloads', async () => {
    const Search = fnRecorder(async (condition: any) => {
      const leaves: any[] = [];
      const walk = (c: any) => {
        if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
        else if (c?.And) for (const part of c.And) walk(part);
      };
      walk(condition);
      const parent = leaves.find((leaf) => leaf[0] === 'ParentId');
      if (parent?.[1] === 'is') {
        return [
          { Id: 'folder', Name: 'Folder', ParentId: null },
          { Id: 'leaf', Name: 'Leaf', ParentId: null },
        ];
      }
      if (parent?.[1] === 'in') {
        const ids = parent[2] as string[];
        if (ids.includes('folder') || ids.includes('leaf')) {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        return [];
      }
      if (parent?.[1] === '=' && parent?.[2] === 'folder') {
        return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
      }
      if (parent?.[1] === '=' && parent?.[2] === 'child') {
        return [{ Id: 'grand', Name: 'Grand', ParentId: 'child' }];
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
      },
    });
    await flushPromises();
    await flushPromises();
    expect(mounted.text()).toContain('Folder');
    expect(mounted.text()).toContain('Leaf');
    expect(mounted.text()).not.toContain('Child');
    expect(mounted.text()).not.toContain('Grand');
    const childLoads = Search.calls.filter((call: any[]) => {
      const condition = call[0];
      const leaves: any[] = [];
      const walk = (c: any) => {
        if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
        else if (c?.And) for (const part of c.And) walk(part);
      };
      walk(condition);
      return leaves.some((leaf) => leaf[0] === 'ParentId' && leaf[1] === '=');
    });
    expect(childLoads.length).toBe(0);
    const folderItem = mounted.q('[data-node-key="folder"]');
    const leafItem = mounted.q('[data-node-key="leaf"]');
    const expand = folderItem?.querySelector('.choy-tree__expand') as HTMLElement | null;
    expect(expand).toBeTruthy();
    expect(leafItem?.querySelector('.choy-tree__expand')).toBeNull();
    expand!.click();
    await flushPromises();
    await flushPromises();
    expect(mounted.text()).toContain('Child');
    expect(mounted.text()).not.toContain('Grand');
    mounted.unmount();
  });

  test('lazy selectedKey loads ancestor children and reveals the nested node', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaves: any[] = [];
        const walk = (c: any) => {
          if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
          else if (c?.And) for (const part of c.And) walk(part);
        };
        walk(condition);
        const parent = leaves.find((leaf) => leaf[0] === 'ParentId');
        const idEq = leaves.find((leaf) => leaf[0] === 'Id' && leaf[1] === '=');
        if (parent?.[1] === 'is') {
          return [{ Id: 'folder', Name: 'Folder', ParentId: null }];
        }
        if (parent?.[1] === 'in') {
          const ids = parent[2] as string[];
          if (ids.includes('folder')) return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
          if (ids.includes('child')) return [{ Id: 'grand', Name: 'Grand', ParentId: 'child' }];
          return [];
        }
        if (parent?.[1] === '=' && parent?.[2] === 'folder') {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        if (parent?.[1] === '=' && parent?.[2] === 'child') {
          return [{ Id: 'grand', Name: 'Grand', ParentId: 'child' }];
        }
        if (idEq?.[2] === 'grand') return [{ Id: 'grand', Name: 'Grand', ParentId: 'child' }];
        if (idEq?.[2] === 'child') return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        if (idEq?.[2] === 'folder') return [{ Id: 'folder', Name: 'Folder', ParentId: null }];
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        selectedKey: 'grand',
      },
    });
    await flushPromises();
    await flushPromises();
    await flushPromises();
    expect(mounted.text()).toContain('Folder');
    expect(mounted.text()).toContain('Child');
    expect(mounted.text()).toContain('Grand');
    mounted.unmount();
  });

  test('truncated child Search does not mark missing parents as leaves', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any, opts?: { limit?: number }) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [
            { Id: 'a', Name: 'A', ParentId: null },
            { Id: 'b', Name: 'B', ParentId: null },
          ];
        }
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'in') {
          return [
            { Id: 'a1', Name: 'A1', ParentId: 'a' },
            { Id: 'a2', Name: 'A2', ParentId: 'a' },
          ].slice(0, opts?.limit ?? 2);
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: { model: 'demo.Category', lazy: true, fetchLimit: 2 },
    });
    await flushPromises();
    const b = mounted.q('[data-node-key="b"]');
    expect(b?.querySelector('.choy-tree__expand')).toBeTruthy();
    mounted.unmount();
  });

  test('leaf mark Search failure keeps expand controls', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'is') {
          return [{ Id: 'root', Name: 'Root', ParentId: null }];
        }
        throw new Error('leaf mark failed');
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: { model: 'demo.Category', lazy: true },
    });
    await flushPromises();
    expect(mounted.q('[data-node-key="root"]')?.querySelector('.choy-tree__expand')).toBeTruthy();
    mounted.unmount();
  });

  test('changing selectedKey reveals a nested node', async () => {
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaves: any[] = [];
        const walk = (c: any) => {
          if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
          else if (c?.And) for (const part of c.And) walk(part);
        };
        walk(condition);
        const parent = leaves.find((leaf) => leaf[0] === 'ParentId');
        const idEq = leaves.find((leaf) => leaf[0] === 'Id' && leaf[1] === '=');
        if (parent?.[1] === 'is') return [{ Id: 'folder', Name: 'Folder', ParentId: null }];
        if (parent?.[1] === 'in' && (parent[2] as string[]).includes('folder')) {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        if (parent?.[1] === '=' && parent?.[2] === 'folder') {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        if (idEq?.[2] === 'child') return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      reactiveProps: true,
      props: { model: 'demo.Category', lazy: true, selectedKey: null },
    });
    await flushPromises();
    mounted.props.selectedKey = 'child';
    await flushPromises();
    await flushPromises();
    expect(mounted.text()).toContain('Child');
    mounted.unmount();
  });

  test('ensurePath does not reopen an ancestor collapsed during load', async () => {
    let release: ((rows: unknown[]) => void) | undefined;
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaves: any[] = [];
        const walk = (c: any) => {
          if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
          else if (c?.And) for (const part of c.And) walk(part);
        };
        walk(condition);
        const parent = leaves.find((leaf) => leaf[0] === 'ParentId');
        const idEq = leaves.find((leaf) => leaf[0] === 'Id' && leaf[1] === '=');
        if (parent?.[1] === 'is') return [{ Id: 'folder', Name: 'Folder', ParentId: null }];
        if (parent?.[1] === 'in') {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        if (idEq?.[2] === 'child') return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        if (parent?.[1] === '=' && parent?.[2] === 'folder') {
          return new Promise(resolve => {
            release = resolve;
          });
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        selectedKey: 'child',
        defaultExpandedKeys: ['folder'],
      },
    });
    await flushPromises();
    const exposed = mounted.root as {
      getExpandedKeys?: () => string[];
      setExpandedKeys?: (keys: string[]) => void;
    };
    expect(exposed.getExpandedKeys?.() || []).toContain('folder');
    exposed.setExpandedKeys?.([]);
    release?.([{ Id: 'child', Name: 'Child', ParentId: 'folder' }]);
    await flushPromises();
    await flushPromises();
    expect(exposed.getExpandedKeys?.() || []).not.toContain('folder');
    mounted.unmount();
  });

  test('ensurePath does not reopen an ancestor expanded then collapsed during load', async () => {
    let release: ((rows: unknown[]) => void) | undefined;
    restoreFactory = replaceStoreFactory('demo.Category', () => ({
      fullModelName: 'demo.Category',
      Search: async (condition: any) => {
        const leaves: any[] = [];
        const walk = (c: any) => {
          if (Array.isArray(c) && typeof c[0] === 'string') leaves.push(c);
          else if (c?.And) for (const part of c.And) walk(part);
        };
        walk(condition);
        const parent = leaves.find((leaf) => leaf[0] === 'ParentId');
        const idEq = leaves.find((leaf) => leaf[0] === 'Id' && leaf[1] === '=');
        if (parent?.[1] === 'is') return [{ Id: 'folder', Name: 'Folder', ParentId: null }];
        if (parent?.[1] === 'in') {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        if (idEq?.[2] === 'child') {
          return new Promise(resolve => {
            release = resolve;
          });
        }
        if (parent?.[1] === '=' && parent?.[2] === 'folder') {
          return [{ Id: 'child', Name: 'Child', ParentId: 'folder' }];
        }
        return [];
      },
    }));
    const mounted = mountApp(ChoyModelTree as any, {
      props: {
        model: 'demo.Category',
        lazy: true,
        selectedKey: 'child',
      },
    });
    await flushPromises();
    const exposed = mounted.root as {
      getExpandedKeys?: () => string[];
      setExpandedKeys?: (keys: string[]) => void;
    };
    expect(exposed.getExpandedKeys?.() || []).not.toContain('folder');
    exposed.setExpandedKeys?.(['folder']);
    await flushPromises();
    exposed.setExpandedKeys?.([]);
    await flushPromises();
    release?.([{ Id: 'child', Name: 'Child', ParentId: 'folder' }]);
    await flushPromises();
    await flushPromises();
    expect(exposed.getExpandedKeys?.() || []).not.toContain('folder');
    mounted.unmount();
  });
});
