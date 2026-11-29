// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import SandboxRecordDemoDialog from './SandboxRecordDemoDialog.vue';

type DemoDialogProps = {
  modelValue: boolean;
  recordId?: string;
  summary?: string;
};

describe('SandboxRecordDemoDialog', () => {
  const origSuccess = ChoyMessage.success;
  const messages: string[] = [];

  beforeEach(() => {
    messages.length = 0;
    ChoyMessage.success = ((m: string) => {
      messages.push(String(m));
    }) as unknown as typeof ChoyMessage.success;
  });

  afterEach(() => {
    ChoyMessage.success = origSuccess;
  });

  function mountDialog(opts: {
    modelValue?: boolean;
    recordId?: string;
    summary?: string;
  } = {}) {
    const pinia = createPinia();
    setActivePinia(pinia);
    let props: DemoDialogProps | null = null;
    const m = mountApp(SandboxRecordDemoDialog as any, {
      props: {
        modelValue: opts.modelValue ?? true,
        recordId: opts.recordId,
        summary: opts.summary,
      },
      reactiveProps: true,
      plugins: [pinia],
      on: {
        'onUpdate:modelValue': (v: boolean) => {
          if (props) props.modelValue = v;
        },
      },
    });
    props = m.props as DemoDialogProps;
    return { m, props };
  }

  test('shows record context from props and list empty copy', async () => {
    const withCtx = mountDialog({ recordId: 'rec-1', summary: 'Virt Lines' });
    await flushPromises();
    await nextTick();
    expect(withCtx.m.text()).toContain('rec-1');
    expect(withCtx.m.text()).toContain('Virt Lines');
    withCtx.m.unmount();

    const listOpen = mountDialog({});
    await flushPromises();
    expect(listOpen.m.text()).toMatch(/No record context|无记录上下文/);
    listOpen.m.unmount();
  });

  test('onSubmit confirms note/record branches and closes', async () => {
    const { m, props } = mountDialog({ recordId: 'r1' });
    await flushPromises();
    const ss = m.setupState() as {
      onSubmit: (ctx: { formData: Record<string, unknown> }) => Promise<unknown>;
    };

    await ss.onSubmit({ formData: { Note: 'hello' } });
    await flushPromises();
    expect(messages.some(x => x.includes('hello'))).toBe(true);
    expect(props.modelValue).toBe(false);
    m.unmount();

    messages.length = 0;
    const noteOnly = mountDialog({});
    await flushPromises();
    await (noteOnly.m.setupState() as typeof ss).onSubmit({ formData: { Note: 'solo' } });
    await flushPromises();
    expect(messages.some(x => x.includes('solo'))).toBe(true);
    expect(noteOnly.props.modelValue).toBe(false);
    noteOnly.m.unmount();

    messages.length = 0;
    const recordOnly = mountDialog({ recordId: 'r2' });
    await flushPromises();
    await (recordOnly.m.setupState() as typeof ss).onSubmit({ formData: { Note: '  ' } });
    await flushPromises();
    expect(messages.length).toBe(1);
    expect(recordOnly.props.modelValue).toBe(false);
    recordOnly.m.unmount();

    messages.length = 0;
    const bare = mountDialog({});
    await flushPromises();
    await (bare.m.setupState() as typeof ss).onSubmit({ formData: {} });
    await flushPromises();
    expect(messages.length).toBe(1);
    expect(bare.props.modelValue).toBe(false);
    bare.m.unmount();
  });

  test('footer cancel closes via shell', async () => {
    const { m, props } = mountDialog({});
    await flushPromises();
    const ss = m.setupState() as {
      onFooterCancel: () => Promise<void>;
      embeddedFormChrome: Record<string, unknown>;
    };
    expect(ss.embeddedFormChrome?.embedded).toBe(true);
    await ss.onFooterCancel();
    await flushPromises();
    expect(props.modelValue).toBe(false);
    m.unmount();
  });

  test('onSubmit rethrows so FormView can take the action-error path', async () => {
    const { m, props } = mountDialog({ recordId: 'r-err' });
    await flushPromises();
    ChoyMessage.success = (() => {
      throw new Error('toast boom');
    }) as unknown as typeof ChoyMessage.success;
    const ss = m.setupState() as {
      onSubmit: (ctx: { formData: Record<string, unknown> }) => Promise<unknown>;
      saving: boolean;
    };
    let rejected: unknown;
    try {
      await ss.onSubmit({ formData: { Note: 'x' } });
    } catch (err) {
      rejected = err;
    }
    await flushPromises();
    expect(rejected instanceof Error && (rejected as Error).message).toBe('toast boom');
    expect(props.modelValue).toBe(true);
    expect(ss.saving).toBe(false);
    m.unmount();

    // Non-Error throw is wrapped so FormView always gets an Error.
    const again = mountDialog({});
    await flushPromises();
    ChoyMessage.success = (() => {
      throw 'plain fail';
    }) as unknown as typeof ChoyMessage.success;
    const againSs = again.m.setupState() as typeof ss;
    let wrapped: unknown;
    try {
      await againSs.onSubmit({ formData: {} });
    } catch (err) {
      wrapped = err;
    }
    await flushPromises();
    expect(wrapped instanceof Error && (wrapped as Error).message).toBe('plain fail');
    expect(again.props.modelValue).toBe(true);
    again.m.unmount();
  });
});
