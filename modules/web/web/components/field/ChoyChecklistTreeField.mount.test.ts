// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, ref } from 'vue';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyFieldBase from './ChoyFieldBase.vue';
import ChoyChecklistTreeField from './ChoyChecklistTreeField.vue';

function makeBinding(initial: unknown, prop = 'FieldPaths') {
  const value = ref(initial);
  return {
    env: { isForm: true, isEditMode: true, viewMode: 'edit', fieldPrefix: null },
    prop,
    meta: { type: 'checklist' } as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => ({})) as any,
    registerFields: () => {},
    store: undefined,
    asView: () => ({ fieldValue: () => value }) as any,
    __value: value,
  };
}

function installFieldBaseStub() {
  stubSfc(ChoyFieldBase as any, {
    name: 'ChoyFieldBase',
    inheritAttrs: false,
    props: {
      binding: { type: Object, required: false },
      toView: { type: Function, default: undefined },
      fromView: { type: Function, default: undefined },
      rules: { type: Array, default: undefined },
      label: { type: String, default: undefined },
      formItemProps: { type: Object, default: undefined },
      vColumnProps: { type: Object, default: undefined },
      required: { type: [Boolean, Function, Object], default: undefined },
      readonly: { type: [Boolean, Function, Object], default: undefined },
      visible: { type: [Boolean, Function, Object], default: undefined },
      cellVisible: { type: [Boolean, Function, Object], default: undefined },
      renderMode: { type: String, default: undefined },
      showInlineError: { type: Boolean, default: undefined },
      inlineErrorSpace: { type: String, default: undefined },
      orientation: { type: String, default: undefined },
    },
    setup(p: any, { slots }: any) {
      const fieldValue = () => {
        const raw = (p.binding as any).fieldRef();
        return computed({
          get: () => {
            const v = raw.value;
            return typeof p.toView === 'function' ? p.toView(v) : v;
          },
          set: next => {
            raw.value = typeof p.fromView === 'function' ? p.fromView(next) : next;
          },
        });
      };
      return () => h('div', { class: 'base' }, [slots.edit?.({ fieldValue })]);
    },
  });
}

describe('ChoyChecklistTreeField mount', () => {
  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
  });

  test('renders tree nodes for checklist paths', async () => {
    installFieldBaseStub();
    const binding = makeBinding(['Name']);
    const mounted = mountApp(ChoyChecklistTreeField as any, {
      props: {
        binding,
        renderMode: 'form',
        nodes: [
          { path: 'Name', label: 'Name' },
          {
            path: 'DefaultCurrencyId',
            label: 'Currency',
            children: [{ path: 'DefaultCurrencyId/Code', label: 'Code' }],
          },
        ],
        defaultExpandAll: true,
      },
    });
    await flushPromises();

    expect(mounted.q('[data-testid=choy-checklist-tree-field]')).not.toBeNull();
    expect(mounted.text()).toContain('Name');
    expect(mounted.text()).toContain('Currency');
    expect(binding.__value.value).toEqual(['Name']);
    mounted.unmount();
  });

  test('shows loading state', async () => {
    installFieldBaseStub();
    const mounted = mountApp(ChoyChecklistTreeField as any, {
      props: {
        binding: makeBinding([]),
        renderMode: 'form',
        loading: true,
        loadingText: 'Loading fields…',
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=choy-checklist-tree-loading]')).not.toBeNull();
    expect(mounted.text()).toContain('Loading fields…');
    mounted.unmount();
  });
});
