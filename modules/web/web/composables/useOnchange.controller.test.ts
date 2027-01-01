// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextTick, ref } from 'vue';

import { disposeOnchange, getOnchangeController } from '@/web/web/composables/useOnchange';
import { fnRecorder, flushPromises } from '@/web/web/__tests__/mountApp';

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitUntil(pred: () => boolean, timeoutMs = 800): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timeout');
    await sleep(10);
  }
}

function makeStore(onchange = fnRecorder(async () => ({ value: {}, messages: [] }))) {
  return {
    metadata: {
      fields: {
        Name: { id: '1', type: 'varchar', typeAnnotation: '' },
        Lines: { id: '2', type: 'one2many', typeAnnotation: '', relationModel: 'demo.line' },
        Amount: { id: '3', type: 'decimal', typeAnnotation: '' },
      },
    },
    state: {} as Record<string, any>,
    Onchange: onchange,
  } as any;
}

describe('useOnchange controller flush residuals', () => {
  // Coverage for internalFlush residuals used by Form/List onchange sessions.
  test('error messages skip value merge but still invoke afterFlush', async () => {
    const onchange = fnRecorder(async () => ({
      value: { Name: 'Patched' },
      messages: [{ level: 'error', message: 'nope' }],
    }));
    const store = makeStore(onchange);
    try {
      const draft = ref({ Id: '1', Name: 'Orig' });
      const ctrl = getOnchangeController(store, 'CtrlErr', {
        getRoot: () => draft.value,
        debounceMs: 0,
      });
      const after = fnRecorder();
      ctrl.registerAfterFlush(after as any);
      await ctrl.markChanged('Name', { flush: true });
      await flushPromises();
      expect(draft.value.Name).toBe('Orig');
      expect(after.calls.length).toBe(1);
      expect((after.calls[0]?.[0] as any)?.result?.messages?.[0]?.level).toBe('error');
    } finally {
      disposeOnchange(store);
    }
  });

  test('applies single-level __collectionPatch by Id and pos', async () => {
    const onchange = fnRecorder(async () => ({
      value: {
        __collectionPatch: {
          Lines: [
            { Id: 'L1', Name: 'Updated' },
            { pos: 1, Name: 'ByPos' },
          ],
        },
        Note: 'top',
      },
      messages: [],
    }));
    const store = makeStore(onchange);
    try {
      const draft = ref({
        Id: '1',
        Note: '',
        Lines: [
          { Id: 'L1', Name: 'A' },
          { Id: 'L2', Name: 'B' },
        ],
      });
      const ctrl = getOnchangeController(store, 'CtrlPatch', {
        getRoot: () => draft.value,
        debounceMs: 0,
      });
      await ctrl.markChanged('Lines', { flush: true });
      await flushPromises();
      expect(draft.value.Lines[0]?.Name).toBe('Updated');
      expect(draft.value.Lines[1]?.Name).toBe('ByPos');
      expect(draft.value.Note).toBe('top');
    } finally {
      disposeOnchange(store);
    }
  });

  test('clears pending when Onchange is missing', async () => {
    const store = {
      metadata: { fields: { Name: { type: 'varchar' } } },
      state: {},
    } as any;
    try {
      const draft = ref({ Id: '1', Name: 'A' });
      const ctrl = getOnchangeController(store, 'CtrlNoFn', {
        getRoot: () => draft.value,
        debounceMs: 0,
      });
      ctrl.pause();
      await ctrl.markChanged('Name');
      expect(ctrl.hasPending()).toBe(true);
      await ctrl.flush();
      expect(ctrl.hasPending()).toBe(false);
    } finally {
      disposeOnchange(store);
    }
  });

  test('registerAfterFlush callback errors are isolated', async () => {
    const onchange = fnRecorder(async () => ({ value: { Name: 'N' }, messages: [] }));
    const store = makeStore(onchange);
    try {
      const draft = ref({ Id: '1', Name: 'A' });
      const ctrl = getOnchangeController(store, 'CtrlCb', {
        getRoot: () => draft.value,
        debounceMs: 0,
      });
      const good = fnRecorder();
      ctrl.registerAfterFlush(() => {
        throw new Error('boom');
      });
      ctrl.registerAfterFlush(good as any);
      await ctrl.markChanged('Name', { flush: true });
      await flushPromises();
      expect(good.calls.length).toBe(1);
      expect(draft.value.Name).toBe('N');
    } finally {
      disposeOnchange(store);
    }
  });

  test('resume schedules flush when pending remains', async () => {
    const onchange = fnRecorder(async () => ({ value: {}, messages: [] }));
    const store = makeStore(onchange);
    try {
      const draft = ref({ Id: '1', Name: 'A' });
      const ctrl = getOnchangeController(store, 'CtrlResume', {
        getRoot: () => draft.value,
        debounceMs: 0,
      });
      ctrl.pause();
      await ctrl.markChanged('Name');
      expect(ctrl.hasPending()).toBe(true);
      expect(onchange.calls.length).toBe(0);
      ctrl.resume();
      await waitUntil(() => onchange.calls.length > 0);
      expect(onchange.calls.length).toBeGreaterThan(0);
    } finally {
      disposeOnchange(store);
    }
  });

  test('reschedules paths queued while an Onchange RPC is in flight', async () => {
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });
    const onchange = fnRecorder(async () => {
      if (onchange.calls.length === 1) await firstGate;
      return { value: {}, messages: [] };
    });
    const store = makeStore(onchange);
    try {
      const draft = ref({ Id: '1', Name: 'A', Amount: 1 });
      const ctrl = getOnchangeController(store, 'CtrlFlushDuringRpc', {
        getRoot: () => draft.value,
        debounceMs: 40,
      });

      const firstFlush = ctrl.markChanged('Name', { flush: true });
      await waitUntil(() => onchange.calls.length === 1);
      expect(ctrl.running.value).toBe(true);

      await ctrl.markChanged('Amount');
      await ctrl.flush();
      expect(ctrl.hasPending()).toBe(true);
      expect(onchange.calls.length).toBe(1);

      await sleep(60);
      expect(onchange.calls.length).toBe(1);

      releaseFirst?.();
      await firstFlush;
      await waitUntil(() => onchange.calls.length === 2, 1500);
      expect(onchange.calls[1]?.[1]).toContain('Amount');
      expect(ctrl.hasPending()).toBe(false);
    } finally {
      releaseFirst?.();
      disposeOnchange(store);
    }
  });

  test('many-to-one object edits flush the top-level field name', async () => {
    const onchange = fnRecorder(async () => ({ value: {}, messages: [] }));
    const store = {
      metadata: {
        fields: {
          PartnerId: { id: '1', type: 'ManyToOne', typeAnnotation: '', relationModel: 'demo.partner' },
        },
      },
      state: {} as Record<string, any>,
      Onchange: onchange,
    } as any;
    try {
      const draft = ref({ Id: '1', PartnerId: { Id: 'p1', DisplayName: 'Old' } });
      const ctrl = getOnchangeController(store, 'CtrlM2O', {
        getRoot: () => draft.value,
        debounceMs: 0,
      });
      ctrl.reset();
      draft.value = { Id: '1', PartnerId: { Id: 'p1', DisplayName: 'Old' } };
      await nextTick();
      await flushPromises();
      draft.value = { Id: '1', PartnerId: { Id: 'p2', DisplayName: 'New' } };
      await waitUntil(() => onchange.calls.length > 0);
      const changed = (onchange.calls[0]?.[1] || []) as string[];
      expect(changed).toContain('PartnerId');
    } finally {
      disposeOnchange(store);
    }
  });
});
