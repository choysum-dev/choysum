// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Patch coverage for checkbox-click early returns on RelationTree handlers.
 */

import { computed, defineComponent, h, ref } from 'vue';

import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyManyToManyIdsTreeField from './ChoyManyToManyIdsTreeField.vue';
import RelationTree from '@/web/web/components/internal/RelationTree.vue';

const RelationTreeStub = defineComponent({
  name: 'RelationTreeStub',
  inheritAttrs: false,
  setup(_: any, { slots }: any) {
    return () => h('div', { class: 'relation-tree-stub' }, slots.default?.({ node: {}, data: {} }));
  },
});

function makeBinding(opts: { items?: any[]; relationStore?: any } = {}): UseField {
  const items = ref(opts.items ? opts.items.slice() : []);
  return {
    env: { isForm: true, isEditMode: true, viewMode: 'edit', fieldPrefix: null },
    prop: 'CategoryIds',
    meta: { type: 'ManyToMany', relationModel: 'demo.Category' } as any,
    fieldRef: () => items as any,
    fieldRefOf: () => items as any,
    recordRef: () => computed(() => ({ Id: 'parent' })) as any,
    registerFields: () => {},
    relationStore: opts.relationStore,
    store: undefined,
    asMutableArray: () => ({
      getItems: () => items.value,
      insertItem: (row: any) => {
        items.value = [...items.value, row];
      },
      clearItems: () => {
        items.value = [];
      },
      removeItemAt: () => {},
    }),
    asView: () => ({ fieldValue: () => items }) as any,
  } as any;
}

function relationStoreStub(overrides: Record<string, unknown> = {}) {
  return {
    fullModelName: 'demo.Category',
    storeId: 'store-tree-1',
    Search: fnRecorder(async () => [{ Id: 'c1', DisplayName: 'Cat', ParentId: null }]),
    ...overrides,
  };
}

describe('ChoyManyToManyIdsTreeField patch coverage', () => {
  beforeEach(() => {
    stubSfc(ChoyFieldBase as any, {
      name: 'ChoyFieldBase',
      inheritAttrs: false,
      props: {
        binding: { type: Object, required: true },
        label: { type: String, default: undefined },
        rules: { type: Array, default: undefined },
        formItemProps: { type: Object, default: undefined },
        required: { type: [Boolean, Function, Object], default: undefined },
        readonly: { type: [Boolean, Function, Object], default: undefined },
        visible: { type: [Boolean, Function, Object], default: undefined },
        cellVisible: { type: [Boolean, Function, Object], default: undefined },
        renderMode: { type: String, default: undefined },
        showInlineError: { type: Boolean, default: undefined },
        preserveModeSlot: { type: Boolean, default: undefined },
      },
      setup(_p: any, { slots }: any) {
        return () => h('div', { class: 'field-base-stub' }, [slots.edit?.({}), slots.display?.({})]);
      },
    });
    stubSfc(RelationTree as any, RelationTreeStub as any);
  });

  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
    restoreSfc(RelationTree as any);
  });

  test('checkbox closest skips expand and stops display capture', async () => {
    const binding = makeBinding({
      items: ['c1'],
      relationStore: relationStoreStub(),
    });
    const m = mountApp(ChoyManyToManyIdsTreeField as any, {
      props: { binding, renderMode: 'form', expandOnClickNode: true },
    });
    await flushPromises();
    const ss = m.setupState() as any;

    const expand = fnRecorder();
    const collapse = fnRecorder();
    const checkboxTarget = {
      closest: (sel: string) => (sel === '.choy-relation-tree__checkbox' ? {} : null),
    } as any;
    const plainTarget = {
      closest: () => null,
    } as any;

    // Line: skip toggle when click originates from checkbox.
    ss.onNodeClick({}, { expand, collapse, expanded: false }, {}, { target: checkboxTarget });
    expect(expand.calls.length).toBe(0);

    // Non-checkbox click still expands.
    ss.onNodeClick({}, { expand, collapse, expanded: false }, {}, { target: plainTarget });
    expect(expand.calls.length).toBe(1);

    const stop = fnRecorder();
    const prevent = fnRecorder();
    // Display capture: only checkbox hits prevent/stop.
    ss.onDisplayTreeClickCapture({
      target: plainTarget,
      preventDefault: prevent,
      stopPropagation: stop,
    });
    expect(prevent.calls.length).toBe(0);

    ss.onDisplayTreeClickCapture({
      target: checkboxTarget,
      preventDefault: prevent,
      stopPropagation: stop,
    });
    expect(prevent.calls.length).toBe(1);
    expect(stop.calls.length).toBe(1);

    m.unmount();
  });

  test('parseChildrenValue / normalizeRow / empty store load residuals', async () => {
    const binding = makeBinding({ items: [], relationStore: undefined });
    const m = mountApp(ChoyManyToManyIdsTreeField as any, {
      props: { binding, renderMode: 'form', lazy: true },
    });
    await flushPromises();
    const ss = m.setupState() as any;
    expect(ss.parseChildrenValue([{ Id: 1 }])).toEqual([{ Id: 1 }]);
    expect(ss.parseChildrenValue('[]')).toEqual([]);
    expect(ss.parseChildrenValue('{ "items": [{"Id":"z"}] }')).toEqual([]);
    expect(ss.parseChildrenValue({ value: ['v1'] })).toEqual(['v1']);
    expect(ss.normalizeRow({ toEntity: () => null })).toEqual({});
    await ss.loadTreeRows();
    expect(ss.treeData).toEqual([]);
    m.unmount();
  });

  test('createModelStore failure warns and leaves relationStore undefined', async () => {
    const warn = fnRecorder();
    const prevWarn = console.warn;
    console.warn = warn as any;
    try {
      const binding = makeBinding({
        items: [],
        relationStore: undefined,
      });
      (binding as any).meta = { type: 'ManyToManyIds', relationModel: 'demo.MissingModel.That.Fails' };
      const m = mountApp(ChoyManyToManyIdsTreeField as any, {
        props: {
          binding,
          renderMode: 'form',
          lazy: true,
          targetModel: 'demo.MissingModel.That.Fails',
        },
      });
      await flushPromises();
      const ss = m.setupState() as any;
      expect(ss.relationStore).toBeFalsy();
      expect(
        warn.calls.some(args => String(args[0] || '').includes('Failed to create store')),
      ).toBe(true);
      m.unmount();
    } finally {
      console.warn = prevWarn;
    }
  });

  test('applySelectedIds from onCheck and Search failure clear', async () => {
    const Search = fnRecorder(async () => {
      throw new Error('ref-tree-search-fail');
    });
    const binding = makeBinding({
      items: [],
      relationStore: relationStoreStub({ Search }),
    });
    const m = mountApp(ChoyManyToManyIdsTreeField as any, {
      props: { binding, renderMode: 'form', lazy: true },
    });
    await flushPromises();
    const ss = m.setupState() as any;
    await ss.loadTreeRows();
    expect(ss.treeData).toEqual([]);

    ss.treeData = [
      {
        __id: 'r1',
        __label: 'R1',
        __order: 0,
        __depth: 1,
        raw: { Id: 'r1', DisplayName: 'R1' },
      },
    ];
    ss.editTreeRef = { getCheckedKeys: () => null, setCheckedKeys: () => {} };
    ss.displayTreeRef = { setCheckedKeys: () => {} };
    ss.onCheck({}, { checkedKeys: ['r1'] });
    const items = binding.asMutableArray().getItems() as unknown[];
    expect(items).toHaveLength(1);
    expect(items[0]).toBe('r1');
    m.unmount();
  });

  test('preloadTreeByLayers failure warns but keeps root rows', async () => {
    const warn = fnRecorder();
    const prevWarn = console.warn;
    console.warn = warn as any;
    try {
      const Search = fnRecorder(async (_cond: unknown, opts?: any) => {
        const fieldList = Array.isArray(opts?.fields) ? opts.fields : [];
        if (fieldList.includes('Childs')) {
          throw new Error('preload-child-search-fail');
        }
        return [{ Id: 'c1', DisplayName: 'Cat', ParentId: null, Sequence: 1 }];
      });
      const binding = makeBinding({
        items: [],
        relationStore: relationStoreStub({ Search }),
      });
      const m = mountApp(ChoyManyToManyIdsTreeField as any, {
        props: {
          binding,
          store: { fullModelName: 'demo.Record', storeId: 'host-1' },
          renderMode: 'form',
          lazy: false,
          childrenField: 'Childs',
          rootCondition: ['ParentId', 'is', null],
        },
      });
      await flushPromises();
      const ss = m.setupState() as any;
      expect(ss.treeData.length).toBeGreaterThan(0);
      expect(
        warn.calls.some(args => String(args[0] || '').includes('preload tree children failed')),
      ).toBe(true);
      m.unmount();
    } finally {
      console.warn = prevWarn;
    }
  });

  test('loadTreeNode lazy child Search failure warns and resolves empty', async () => {
    const warn = fnRecorder();
    const prevWarn = console.warn;
    console.warn = warn as any;
    const Search = fnRecorder(async () => {
      throw new Error('lazy-child-search-fail');
    });
    try {
      const binding = makeBinding({
        items: [],
        relationStore: relationStoreStub({ Search }),
      });
      const m = mountApp(ChoyManyToManyIdsTreeField as any, {
        props: { binding, renderMode: 'form', lazy: true },
      });
      await flushPromises();
      const ss = m.setupState() as any;
      const data: any = {
        __id: 'n1',
        __depth: 1,
        __childrenLoaded: false,
        raw: { Id: 'n1' },
      };
      let resolved: any = null;
      await ss.loadTreeNode({ level: 1, data }, (rows: any) => {
        resolved = rows;
      });
      expect(resolved).toEqual([]);
      expect(data.__childrenLoaded).toBe(true);
      expect(
        warn.calls.some(args => String(args[0] || '').includes('lazy load node children failed')),
      ).toBe(true);
      m.unmount();
    } finally {
      console.warn = prevWarn;
    }
  });
});
