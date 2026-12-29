// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent } from 'vue';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { useDocumentTagFilter } from './useDocumentTagFilter';

type FeStoreHook = (model: string, opts?: unknown) => unknown;

function installStoreHook(factory: FeStoreHook): () => void {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = factory;
  return () => {
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  };
}

function leaf(condition: any): any {
  return Array.isArray(condition?.And) ? condition.And[0] : condition;
}

function mountFilter(query: Record<string, string> = {}) {
  const { router, route } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: query.tag ? `/document/documents?tag=${encodeURIComponent(query.tag)}` : '/document/documents',
      query,
    },
  });
  const Host = defineComponent({
    setup() {
      return useDocumentTagFilter();
    },
    template: '<div>{{ selectedTagIds.join(",") }}</div>',
  });
  const mounted = mountApp(Host, { plugins: [router] });
  return { mounted, route };
}

describe('useDocumentTagFilter', () => {
  let restoreHook: (() => void) | undefined;

  afterEach(() => {
    restoreHook?.();
    restoreHook = undefined;
  });

  test('searches tags by keyword and filters documents through DocumentTag joins', async () => {
    const tagSearches: unknown[] = [];
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return {
          Search: async (domain: unknown) => {
            tagSearches.push(domain);
            const cond = leaf(domain);
            if (Array.isArray(cond) && cond[0] === 'Id') {
              return [{ Id: 't1', Name: '合同' }];
            }
            if (Array.isArray(cond) && cond[0] === 'Name') {
              return [{ Id: 't1', Name: '合同' }];
            }
            return [
              { Id: 't1', Name: '合同' },
              { Id: 't2', Name: '发票' },
            ];
          },
        };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async (condition: any) => {
            const cond = leaf(condition);
            const ids = Array.isArray(cond) && cond[0] === 'TagId' ? cond[2] : [];
            const rows = [
              { DocumentId: { Id: 'd1' }, TagId: 't1' },
              { DocumentId: 'd2', TagId: { Id: 't1' } },
              { DocumentId: 'd3', TagId: 't2' },
            ];
            return rows.filter(row => ids.includes(typeof row.TagId === 'string' ? row.TagId : row.TagId.Id));
          },
        };
      }
      return null;
    });

    const { mounted, route } = mountFilter();
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.tagCondition).toBeUndefined();

    await ss.searchTags('合');
    expect(tagSearches.some(domain => JSON.stringify(domain) === JSON.stringify({ And: [['Name', 'ilike', '%合%']] }))).toBe(
      true,
    );
    expect(ss.tagSuggestions.map((tag: any) => tag.Id)).toEqual(['t1']);

    ss.addTag('t1', '合同');
    await flushPromises();
    expect(ss.selectedTagIds).toEqual(['t1']);
    expect(ss.selectedTags).toEqual([{ Id: 't1', Name: '合同' }]);
    expect(route.query.tag).toBe('t1');
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1', 'd2']]] });

    ss.removeTag('t1');
    await flushPromises();
    expect(ss.tagCondition).toBeUndefined();
    expect(route.query.tag).toBeUndefined();
    mounted.unmount();
  });

  test('query.tag selects tags and keeps documents that own every selected tag', async () => {
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return {
          Search: async () => [
            { Id: 't1', Name: '合同' },
            { Id: 't9', Name: '空' },
          ],
        };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async () => [
            { DocumentId: 'd1', TagId: 't1' },
            { DocumentId: 'd1', TagId: 't9' },
            { DocumentId: 'd2', TagId: 't1' },
          ],
        };
      }
      return null;
    });

    const { mounted, route } = mountFilter({ tag: 't1,t9' });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.selectedTagIds).toEqual(['t1', 't9']);
    expect(ss.selectedTags.map((tag: any) => tag.Name)).toEqual(['合同', '空']);
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1']]] });

    ss.removeTag('t9');
    await flushPromises();
    expect(route.query.tag).toBe('t1');
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1', 'd2']]] });
    mounted.unmount();
  });

  test('empty joins match no documents', async () => {
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return { Search: async () => [{ Id: 't9', Name: '空' }] };
      }
      if (model === 'document.DocumentTag') {
        return { Search: async () => [] };
      }
      return null;
    });

    const { mounted } = mountFilter({ tag: 't9' });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.selectedTagIds).toEqual(['t9']);
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['__document_tag_filter_none__']]] });
    mounted.unmount();
  });

  test('selectTag clears on empty id and search/match failures settle empty', async () => {
    const errors: string[] = [];
    const origError = ChoyMessage.error;
    ChoyMessage.error = ((msg: string) => {
      errors.push(String(msg || ''));
    }) as typeof ChoyMessage.error;
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return {
          Search: async () => {
            throw new Error('tag search failed');
          },
        };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async () => {
            throw new Error('join search failed');
          },
        };
      }
      return null;
    });

    const { mounted } = mountFilter({ tag: 't1' });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['__document_tag_filter_none__']]] });
    expect(errors).toEqual(['Tag filter failed']);
    await ss.searchTags('x');
    expect(ss.tagSuggestions).toEqual([]);
    ss.selectTag('');
    await flushPromises();
    expect(ss.selectedTagIds).toEqual([]);
    ss.selectTag('t2');
    await flushPromises();
    expect(ss.selectedTagIds).toEqual(['t2']);
    mounted.unmount();
    ChoyMessage.error = origError;
  });

  test('keeps previous tag matches when a later lookup fails', async () => {
    const errors: string[] = [];
    const origError = ChoyMessage.error;
    ChoyMessage.error = ((msg: string) => {
      errors.push(String(msg || ''));
    }) as typeof ChoyMessage.error;
    let failJoins = false;
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return { Search: async () => [{ Id: 't1', Name: '合同' }, { Id: 't9', Name: '发票' }] };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async () => {
            if (failJoins) throw new Error('join search failed');
            return [{ DocumentId: 'd1', TagId: 't1' }];
          },
        };
      }
      return null;
    });

    const { mounted } = mountFilter({ tag: 't1' });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1']]] });
    failJoins = true;
    ss.addTag('t9', '发票');
    await flushPromises();
    expect(ss.selectedTagIds).toEqual(['t1', 't9']);
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1']]] });
    expect(errors).toEqual(['Tag filter failed']);
    mounted.unmount();
    ChoyMessage.error = origError;
  });

  test('pages DocumentTag joins past the first page', async () => {
    const offsets: number[] = [];
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return { Search: async () => [{ Id: 't1', Name: '合同' }] };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async (_condition: unknown, opts?: { offset?: number }) => {
            const offset = Number(opts?.offset || 0);
            offsets.push(offset);
            if (offset === 0) {
              return Array.from({ length: 500 }, (_, i) => ({ DocumentId: `d${i}`, TagId: 't1' }));
            }
            return [{ DocumentId: 'd500', TagId: 't1' }];
          },
        };
      }
      return null;
    });

    const { mounted } = mountFilter({ tag: 't1' });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(offsets).toEqual([0, 500]);
    expect(ss.tagCondition.And[0][2]).toContain('d500');
    expect(ss.tagCondition.And[0][2]).toHaveLength(501);
    mounted.unmount();
  });

  test('stale tag lookups do not overwrite a newer selection', async () => {
    const resolveLookups: Array<(rows: unknown[]) => void> = [];
    const searchLookups: Array<(rows: unknown[]) => void> = [];
    const matchLookups: Array<(rows: unknown[]) => void> = [];
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return {
          Search: async (domain: unknown) => {
            const cond = leaf(domain);
            if (Array.isArray(cond) && cond[0] === 'Id') {
              return new Promise(resolve => {
                resolveLookups.push(resolve);
              });
            }
            return new Promise(resolve => {
              searchLookups.push(resolve);
            });
          },
        };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async () =>
            new Promise(resolve => {
              matchLookups.push(resolve);
            }),
        };
      }
      return null;
    });

    const { mounted } = mountFilter({ tag: 't1' });
    const ss = mounted.setupState() as any;
    await flushPromises();
    const pendingSearch = ss.searchTags('合');
    ss.addTag('t9', '发票');
    await flushPromises();
    resolveLookups[resolveLookups.length - 1]?.([
      { Id: 't1', Name: '合同' },
      { Id: 't9', Name: '发票' },
    ]);
    searchLookups[searchLookups.length - 1]?.([{ Id: 't9', Name: '发票' }]);
    matchLookups[matchLookups.length - 1]?.([
      { DocumentId: 'new', TagId: 't1' },
      { DocumentId: 'new', TagId: 't9' },
    ]);
    await flushPromises();
    resolveLookups[0]?.([{ Id: 't1', Name: '旧' }]);
    searchLookups[0]?.([{ Id: 't1', Name: '旧搜' }]);
    matchLookups[0]?.([{ DocumentId: 'old', TagId: 't1' }]);
    await pendingSearch;
    await flushPromises();
    expect(ss.selectedTagIds).toEqual(['t1', 't9']);
    expect(ss.selectedTags).toEqual([
      { Id: 't1', Name: '合同' },
      { Id: 't9', Name: '发票' },
    ]);
    expect(ss.tagSuggestions.map((tag: { Id: string }) => tag.Id)).toEqual([]);
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['new']]] });
    mounted.unmount();
  });

  test('keeps the previous tag matches while a newer lookup is pending', async () => {
    const matchLookups: Array<(rows: unknown[]) => void> = [];
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return { Search: async () => [{ Id: 't1', Name: '合同' }, { Id: 't9', Name: '发票' }] };
      }
      if (model === 'document.DocumentTag') {
        return {
          Search: async () =>
            new Promise(resolve => {
              matchLookups.push(resolve);
            }),
        };
      }
      return null;
    });
    const { mounted } = mountFilter();
    const ss = mounted.setupState() as any;
    ss.addTag('t1', '合同');
    await flushPromises();
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['__document_tag_filter_none__']]] });
    matchLookups[0]?.([{ DocumentId: 'd1', TagId: 't1' }]);
    await flushPromises();
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1']]] });
    ss.addTag('t9', '发票');
    await flushPromises();
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1']]] });
    matchLookups[matchLookups.length - 1]?.([
      { DocumentId: 'd1', TagId: 't1' },
      { DocumentId: 'd1', TagId: 't9' },
    ]);
    await flushPromises();
    expect(ss.tagCondition).toEqual({ And: [['Id', 'in', ['d1']]] });
    mounted.unmount();
  });

  test('resolveSelectedTags refreshes a renamed tag chip', async () => {
    let name = '合同';
    restoreHook = installStoreHook((model: string) => {
      if (model === 'document.Tag') {
        return { Search: async () => [{ Id: 't1', Name: name }] };
      }
      if (model === 'document.DocumentTag') {
        return { Search: async () => [{ DocumentId: 'd1', TagId: 't1' }] };
      }
      return null;
    });
    const { mounted } = mountFilter({ tag: 't1' });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.selectedTags).toEqual([{ Id: 't1', Name: '合同' }]);
    name = '契约';
    ss.addTag('t9', '发票');
    await flushPromises();
    expect(ss.selectedTags.map((tag: { Name: string }) => tag.Name)).toEqual(['契约', '发票']);
    mounted.unmount();
  });

  test('disabled tag filter ignores and clears a tag query', async () => {
    let searches = 0;
    restoreHook = installStoreHook(() => ({
      Search: async () => {
        searches += 1;
        return [];
      },
    }));
    const { router, route } = createFeStubRouter({
      route: {
        path: '/document/trash',
        fullPath: '/document/trash?tag=t1',
        query: { tag: 't1' },
      },
    });
    const Host = defineComponent({
      setup() {
        return useDocumentTagFilter({ enabled: false });
      },
      template: '<div>{{ selectedTagIds.join(",") }}</div>',
    });
    const mounted = mountApp(Host, { plugins: [router] });
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.selectedTagIds).toEqual([]);
    expect(ss.tagCondition).toBeUndefined();
    expect(route.query.tag).toBeUndefined();
    expect(searches).toBe(0);
    mounted.unmount();
  });
});
