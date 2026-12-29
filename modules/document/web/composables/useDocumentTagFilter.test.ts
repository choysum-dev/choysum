// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent } from 'vue';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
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
});
