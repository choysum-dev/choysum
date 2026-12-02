// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Mount wiring for DecimalField. Pure format/scale helpers live in decimalHelpers.test.ts.
 */

import { computed, defineComponent, h, nextTick, provide, reactive, ref } from 'vue';
import Decimal from '@/core/utils/decimal';

import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyDecimalField from './ChoyDecimalField.vue';
import ChoyFieldBase from './ChoyFieldBase.vue';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';

function makeBinding(
  record: Record<string, unknown>,
  meta: Record<string, unknown> = { type: 'decimal' }
): UseField & { __registered: string[]; __value: any; __recordRef: any; meta: any } {
  const value = ref(record.Amount ?? null);
  const recordRef = ref(record);
  const registered: string[] = [];
  const reactiveMeta = reactive({ ...meta });
  return {
    env: { isForm: true, isEditMode: true, viewMode: 'edit', fieldPrefix: null },
    prop: 'Amount',
    meta: reactiveMeta as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => recordRef.value) as any,
    registerFields: (path: string) => {
      registered.push(path);
    },
    store: undefined,
    asView: () => ({ fieldValue: () => value }) as any,
    __registered: registered,
    __value: value,
    __recordRef: recordRef,
  } as any;
}

const lastBaseProps: { current: Record<string, unknown> | null } = { current: null };

function installFieldBaseStub(mode: 'slots' | 'rules' = 'slots') {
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
    },
    setup(p: any, { slots }: any) {
      lastBaseProps.current = p;
      if (mode === 'rules') {
        return () => h('div', { class: 'rules', 'data-count': String((p.rules as any[])?.length || 0) });
      }
      const fieldValue = () => (p.binding as any).fieldRef();
      const record = () => ({ value: (p.binding as any).recordRef().value });
      return () =>
        h('div', { class: 'base' }, [slots.display?.({ fieldValue, record }), slots.edit?.({ fieldValue, record })]);
    },
  });
}


function setInput(el: HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function mountField(binding: any, props: Record<string, unknown> = {}, baseMode: 'slots' | 'rules' = 'slots') {
  lastBaseProps.current = null;
  installFieldBaseStub(baseMode);
  return mountApp(ChoyDecimalField as any, {
    props: {
      binding,
      renderMode: 'form',
      bufferStrategy: 'live',
      commitOnBlur: true,
      ...props,
    },
  });
}

describe('DecimalField mount wiring', () => {
  afterEach(() => {
    restoreSfc(ChoyFieldBase as any);
  });

  test('pads display when meta.scale or props.scale is declared (mount wiring)', async () => {
    const withMeta = makeBinding({ Amount: new Decimal('0.01') }, { type: 'decimal', scale: 4 });
    const metaMount = mountField(withMeta, { readonly: true });
    await flushPromises();
    expect(metaMount.q('.choy-field-display-text')?.textContent).toBe('0.0100');
    metaMount.unmount();
    restoreSfc(ChoyFieldBase as any);

    const withProps = makeBinding({ Amount: new Decimal('1.2') });
    const propsMount = mountField(withProps, { readonly: true, scale: 2 });
    await flushPromises();
    expect(propsMount.q('.choy-field-display-text')?.textContent).toBe('1.20');
    propsMount.unmount();
  });

  test('resolves scaleField from sibling / metrics__max and registers the path', async () => {
    const binding = makeBinding(
      { Amount: new Decimal('1.2345'), AmountScale: 2 },
      { type: 'decimal', scaleField: 'AmountScale' }
    );
    const m = mountField(binding, { readonly: true });
    await flushPromises();
    expect(binding.__registered).toContain('AmountScale');
    expect(m.q('.choy-field-display-text')?.textContent).toBe('1.23');

    binding.__value.value = new Decimal('9.999');
    binding.__recordRef.value = {
      Amount: binding.__value.value,
      metrics: { AmountScale__max: 1 },
    };
    await nextTick();
    await flushPromises();
    expect(m.q('.choy-field-display-text')?.textContent).toBe('10.0');
    m.unmount();
  });

  test('live-commits edits using DB soft max 18 when scale is unset', async () => {
    const binding = makeBinding({ Amount: new Decimal('1') });
    const m = mountField(binding);
    await flushPromises();
    const input = m.q('input.choy-decimal-input') as HTMLInputElement;
    setInput(input, '1abc');
    await nextTick();
    expect(new Decimal(binding.__value.value).toString()).toBe('1');
    expect(input.value).toBe('1');

    setInput(input, '1.234567890123456789');
    await flushPromises();
    expect(new Decimal(binding.__value.value).toString()).toBe('1.234567890123456789');

    setInput(input, '1.2345678901234567890');
    await flushPromises();
    expect(new Decimal(binding.__value.value).toString()).toBe('1.234567890123456789');
    m.unmount();
  });

  test('quantizes edits to declared props.scale', async () => {
    const binding = makeBinding({ Amount: new Decimal('1') });
    const m = mountField(binding, { scale: 2 });
    await flushPromises();
    const input = m.q('input.choy-decimal-input') as HTMLInputElement;
    setInput(input, '1.239');
    await flushPromises();
    expect(new Decimal(binding.__value.value).toString()).toBe('1');
    setInput(input, '1.23');
    await flushPromises();
    expect(new Decimal(binding.__value.value).toString()).toBe('1.23');
    m.unmount();
  });

  test('validates via internal rule using edit scale', async () => {
    const binding = makeBinding({ Amount: '1.239' }, { type: 'decimal', scale: 2 });
    const m = mountField(binding, {}, 'rules');
    await flushPromises();
    const rules = (lastBaseProps.current?.rules || []) as any[];
    const rule = rules[rules.length - 1];
    let err: Error | undefined;
    await new Promise<void>(resolve => {
      rule.validator({}, '1.239', (e?: Error) => {
        err = e;
        resolve();
      });
    });
    expect(err?.message).toMatch(/Decimal places|exceed/i);

    await new Promise<void>(resolve => {
      rule.validator({}, '1.23', (e?: Error) => {
        err = e;
        resolve();
      });
    });
    expect(err).toBeUndefined();
    m.unmount();
  });

  test('maps toView/fromView and displays aggregate metrics', async () => {
    const binding = makeBinding({
      Amount: null,
      metrics: { Amount__sum: new Decimal('9.5') },
    });
    const m = mountField(binding, { agg: 'sum', readonly: true });
    await flushPromises();
    expect(m.q('.choy-field-display-text')?.textContent || '').toContain('9.5');

    const toView = lastBaseProps.current?.toView as (v: unknown) => unknown;
    const fromView = lastBaseProps.current?.fromView as (v: unknown) => unknown;
    expect(toView(new Decimal('1'))).toBe('1');
    expect(fromView('2.5')).toBeTruthy();
    expect(fromView(null)).toBeNull();
    expect(toView('nope')).toBeNull();
    m.unmount();
  });

  test('bootstraps via useField when binding is omitted', async () => {
    installFieldBaseStub('slots');
      const draft = reactive({ Amount: new Decimal('1') });
    const Host = defineComponent({
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        provide('form-root', { draft });
        return () =>
          h(ChoyDecimalField as any, {
            store: {} as any,
            prop: 'Amount',
            renderMode: 'form',
            readonly: true,
          });
      },
    });
    const m = mountApp(Host);
    await flushPromises();
    expect(m.q('.choy-field-display-text')?.textContent).toBe('1');
    m.unmount();
  });

  test('falls back currentScale to 18 when getScale returns out of range', async () => {
    const binding = makeBinding({ Amount: new Decimal('1') });
    const m = mountField(binding, { scale: 99 });
    await flushPromises();
    const input = m.q('input.choy-decimal-input') as HTMLInputElement;
    setInput(input, '1.5');
    await flushPromises();
    expect(new Decimal(binding.__value.value).toString()).toBe('1.5');
    m.unmount();
  });

  test('form empty placeholder stays blank and clears empty drafts', async () => {
    const binding = makeBinding({ Amount: null });
    const m = mountField(binding, { readonly: true, renderMode: 'form' });
    await flushPromises();
    expect(m.q('.choy-decimal-display--empty')).toBeTruthy();
    expect((m.q('.choy-decimal-display--empty')?.textContent || '').trim()).toBe('');
    m.unmount();

    const editable = makeBinding({ Amount: new Decimal('2') });
    const editMount = mountField(editable, { nullable: true });
    await flushPromises();
    const input = editMount.q('input.choy-decimal-input') as HTMLInputElement;
    setInput(input, '');
    await flushPromises();
    expect(editable.__value.value).toBeNull();
    editMount.unmount();
  });

  test('nested prop registers sibling scaleField and rejects empty/invalid view maps', async () => {
    const binding = makeBinding(
      { Amount: new Decimal('1.25'), Scale: 3 },
      { type: 'decimal', scaleField: 'Scale' }
    );
    (binding as any).prop = 'Line.Amount';
    const m = mountField(binding, { readonly: true });
    await flushPromises();
    expect(binding.__registered).toContain('Line.Scale');
    m.unmount();

    const mapBinding = makeBinding({ Amount: null });
    const mapMount = mountField(mapBinding, {}, 'rules');
    await flushPromises();
    const toView = lastBaseProps.current?.toView as (v: unknown) => unknown;
    const fromView = lastBaseProps.current?.fromView as (v: unknown) => unknown;
    expect(toView(null)).toBeNull();
    expect(toView('')).toBeNull();
    expect(toView('not-a-number')).toBeNull();
    expect(fromView(null)).toBeNull();
    expect(fromView('')).toBeNull();
    expect(fromView('bad')).toBeNull();
    mapMount.unmount();
  });

  test('validator accepts empty value and rejects out-of-range min/max', async () => {
    const binding = makeBinding({ Amount: null }, { type: 'decimal', scale: 2 });
    const m = mountField(binding, { min: 1, max: 10 }, 'rules');
    await flushPromises();
    const rules = (lastBaseProps.current?.rules || []) as any[];
    const rule = rules[rules.length - 1];

    async function validate(value: unknown): Promise<Error | undefined> {
      return await new Promise<Error | undefined>(resolve => {
        rule.validator({}, value, (e?: Error) => resolve(e));
      });
    }

    expect(await validate(null)).toBeUndefined();
    expect(await validate('')).toBeUndefined();
    expect((await validate('0.5'))?.message).toBe('Must not be less than 1');
    expect((await validate('11'))?.message).toBe('Must not be greater than 10');
    expect(await validate('5.00')).toBeUndefined();
    m.unmount();
  });

  test('blur finalizes trailing-dot intermediate input', async () => {
    const binding = makeBinding({ Amount: new Decimal('5') });
    const m = mountField(binding, { scale: 2 });
    await flushPromises();
    const input = m.q('input.choy-decimal-input') as HTMLInputElement;
    setInput(input, '1.');
    await nextTick();
    expect(new Decimal(binding.__value.value).toString()).toBe('5');
    input.dispatchEvent(new Event('blur', { bubbles: true }));
    await flushPromises();
    expect(new Decimal(binding.__value.value).toString()).toBe('1');
    m.unmount();
  });

  test('invalid dotted input resyncs controlled raw without committing', async () => {
    const binding = makeBinding({ Amount: new Decimal('1.2') });
    const m = mountField(binding, { scale: 2 });
    await flushPromises();
    const input = m.q('input.choy-decimal-input') as HTMLInputElement;
    setInput(input, '1.2.3');
    await nextTick();
    expect(new Decimal(binding.__value.value).toString()).toBe('1.2');
    expect(input.value).toBe('1.2');
    m.unmount();
  });

  test('resolveDisplayValue prefers agg alias then unique metrics', async () => {
    const aliasBinding = makeBinding({
      Amount: null,
      TotalAmount: new Decimal('12.5'),
    });
    const aliasMount = mountField(aliasBinding, {
      agg: { agg: 'sum', alias: 'TotalAmount' },
      readonly: true,
    });
    await flushPromises();
    expect(aliasMount.q('.choy-field-display-text')?.textContent || '').toContain('12.5');
    aliasMount.unmount();

    const uniqueBinding = makeBinding({
      Amount: null,
      metrics: { Amount__avg: new Decimal('3.25') },
    });
    const uniqueMount = mountField(uniqueBinding, { readonly: true });
    await flushPromises();
    expect(uniqueMount.q('.choy-field-display-text')?.textContent || '').toContain('3.25');
    uniqueMount.unmount();
  });

  test('validator rejects non-finite and over-precision totals', async () => {
    const binding = makeBinding({ Amount: null }, { type: 'decimal', scale: 2, precision: 4 });
    const m = mountField(binding, { precision: 4 }, 'rules');
    await flushPromises();
    const rules = (lastBaseProps.current?.rules || []) as any[];
    const rule = rules[rules.length - 1];

    async function validate(value: unknown): Promise<Error | undefined> {
      return await new Promise<Error | undefined>(resolve => {
        rule.validator({}, value, (e?: Error) => resolve(e));
      });
    }

    expect((await validate('not-a-number'))?.message).toMatch(/valid number/i);
    expect((await validate(Infinity))?.message).toMatch(/valid number/i);
    expect((await validate(new Decimal(NaN)))?.message).toMatch(/valid number/i);
    expect((await validate('12345.67'))?.message).toMatch(/Total digits|exceed/i);
    expect(await validate('12.34')).toBeUndefined();
    m.unmount();
  });

  test('table renderMode skips form empty placeholder chrome', async () => {
    const binding = makeBinding({ Amount: null });
    (binding.env as { isForm: boolean }).isForm = false;
    const m = mountField(binding, { readonly: true, renderMode: 'table' });
    await flushPromises();
    expect(m.q('.choy-decimal-display--empty')).toBeNull();
    m.unmount();
  });

  test('meta.round ROUND_DOWN affects padded display text', async () => {
    const binding = makeBinding(
      { Amount: new Decimal('1.239') },
      { type: 'decimal', scale: 2, round: 'ROUND_DOWN' }
    );
    const m = mountField(binding, { readonly: true });
    await flushPromises();
    expect(m.q('.choy-field-display-text')?.textContent).toBe('1.23');
    m.unmount();
  });
});
