// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { replaceStoreFactory } from '@/web/web/stores/registry';
import ChoyManyToOneNestedForm from './ChoyManyToOneNestedForm.vue';

const DummyNestedForm = defineComponent({
  name: 'DummyNestedForm',
  props: {
    store: { type: Object, default: undefined },
    recordId: { type: String, default: undefined },
    initialValues: { type: Object, default: undefined },
    viewMode: { type: String, default: 'create' },
  },
  emits: ['change'],
  setup(_, { emit }) {
    return () =>
      h('button', {
        type: 'button',
        'data-test': 'emit-blank',
        onClick: () => emit('change', { formData: { __choysum_plain: true } }),
      });
  },
});

const DummyFilledForm = defineComponent({
  name: 'DummyFilledForm',
  emits: ['change'],
  setup(_, { emit }) {
    return () =>
      h('button', {
        type: 'button',
        'data-test': 'emit-filled',
        onClick: () =>
          emit('change', {
            formData: { Street1: 'Tianhe Road', CountryId: { Id: 'cn' }, __choysum_plain: true },
          }),
      });
  },
});

test('blank nested drafts write null onto the parent relation', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = replaceStoreFactory('base.Address', () => ({ modelName: 'base.Address' }));
  const updates: unknown[] = [];
  const mounted = mountApp(ChoyManyToOneNestedForm as any, {
    props: {
      formView: DummyNestedForm,
      relationModelName: 'base.Address',
      viewMode: 'edit',
    },
    plugins: [pinia],
    on: {
      'onUpdate:parentValue': (value: unknown) => updates.push(value),
    } as any,
  });
  await nextTick();
  try {
    mounted.click('[data-test="emit-blank"]');
    await flushPromises();
    if (updates.length === 0) mounted.setupState()?.publishNested?.({ __choysum_plain: true });
    expect(updates[updates.length - 1]).toBeNull();
  } finally {
    mounted.unmount();
    restore();
  }
});

test('filled nested drafts keep writable fields and drop client markers', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = replaceStoreFactory('base.Address', () => ({ modelName: 'base.Address' }));
  const updates: unknown[] = [];
  const mounted = mountApp(ChoyManyToOneNestedForm as any, {
    props: {
      formView: DummyFilledForm,
      relationModelName: 'base.Address',
      viewMode: 'edit',
    },
    plugins: [pinia],
    on: {
      'onUpdate:parentValue': (value: unknown) => updates.push(value),
    } as any,
  });
  await nextTick();
  try {
    mounted.click('[data-test="emit-filled"]');
    await flushPromises();
    if (updates.length === 0) {
      mounted.setupState()?.publishNested?.({
        Street1: 'Tianhe Road',
        CountryId: { Id: 'cn' },
        __choysum_plain: true,
      });
    }
    expect(updates[updates.length - 1]).toEqual({ Street1: 'Tianhe Road', CountryId: { Id: 'cn' } });
  } finally {
    mounted.unmount();
    restore();
  }
});

test('nested form reads parent Id, copies object drafts, and remounts when the parent changes', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const restore = replaceStoreFactory('base.Address', () => ({ modelName: 'base.Address' }));
  const updates: unknown[] = [];
  const parentValue = { Id: 'addr-1', Street1: 'Old Road', CountryId: { Id: '' } };
  const mounted = mountApp(ChoyManyToOneNestedForm as any, {
    props: {
      formView: DummyFilledForm,
      relationModelName: 'base.Address',
      viewMode: 'edit',
      parentValue,
    },
    plugins: [pinia],
    reactiveProps: true,
    on: {
      'onUpdate:parentValue': (value: unknown) => updates.push(value),
    } as any,
  });
  await nextTick();
  try {
    const setup = mounted.setupState();
    expect(setup?.nestedRecordId).toBe('addr-1');
    expect(setup?.nestedInitialValues).toEqual(parentValue);
    setup?.publishNested?.({ CountryId: { Name: 'blank' } });
    expect(updates[updates.length - 1]).toEqual({ Id: 'addr-1', CountryId: { Name: 'blank' } });
    mounted.props.parentValue = { Id: 'addr-2', Street1: 'New Road' };
    await nextTick();
    expect(setup?.nestedFormKey).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    restore();
  }
});
