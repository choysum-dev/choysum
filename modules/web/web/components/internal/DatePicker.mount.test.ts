// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * DatePicker empty / clear / disabled wiring. Pure parse/format lives in datePickerHelpers.test.ts.
 */

import { defineComponent, h, nextTick, ref } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import DatePicker from './DatePicker.vue';

function mountPicker(initial: string | null, extra: Record<string, unknown> = {}) {
  const model = ref<string | null>(initial);
  const Host = defineComponent({
    setup() {
      return () =>
        h(DatePicker as any, {
          modelValue: model.value,
          'onUpdate:modelValue': (v: string | null) => {
            model.value = v;
          },
          clearable: true,
          ...extra,
        });
    },
  });
  const m = mountApp(Host);
  return { m, model };
}

describe('DatePicker mount wiring', () => {
  test('empty model shows placeholder and hides clear until a value exists', async () => {
    const { m, model } = mountPicker(null, { placeholder: 'Pick a day' });
    await flushPromises();
    let trigger = m.q('[data-anchor="choy.internal.date-picker"]') as HTMLElement | null;
    expect(trigger).not.toBeNull();
    expect(String(trigger!.textContent || '').includes('Pick a day')).toBe(true);
    expect(m.q('[data-testid=choy-date-picker-clear]')).toBeNull();

    model.value = '2026-09-23';
    await nextTick();
    await flushPromises();
    trigger = m.q('[data-anchor="choy.internal.date-picker"]') as HTMLElement | null;
    expect(trigger).not.toBeNull();
    expect(String(trigger!.textContent || '').includes('2026-09-23')).toBe(true);
    expect(m.q('[data-testid=choy-date-picker-clear]')).not.toBeNull();

    model.value = null;
    await nextTick();
    await flushPromises();
    expect(m.q('[data-testid=choy-date-picker-clear]')).toBeNull();
    m.unmount();
  });

  test('disabled value stays clearless', async () => {
    const { m } = mountPicker('2026-01-05', { disabled: true });
    await flushPromises();
    expect(m.q('[data-testid=choy-date-picker-clear]')).toBeNull();
    const trigger = m.q('[data-anchor="choy.internal.date-picker"]') as HTMLButtonElement | null;
    expect(!!trigger?.disabled).toBe(true);
    m.unmount();
  });

  test('whitespace-only model is treated as empty for clear affordance', async () => {
    const { m } = mountPicker('   ');
    await flushPromises();
    expect(m.q('[data-testid=choy-date-picker-clear]')).toBeNull();
    m.unmount();
  });
});
