// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { watch } from 'vue';

import { flushPromises, fnRecorder } from '@/web/web/__tests__/mountApp';
import {
  resolveConfirmChoy,
  useConfirmChoyStore,
} from '@/web/web/composables/confirmChoyAction';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { useOnchangeAggregation } from '@/web/web/composables/useOnchangeAggregation';

describe('useOnchangeAggregation', () => {
  let stopConfirmWatch: (() => void) | undefined;
  let autoConfirmChoice: 'confirm' | 'cancel' | 'dismiss' = 'confirm';
  const origError = ChoyMessage.error;
  const origWarn = ChoyMessage.warning;
  const origInfo = ChoyMessage.info;

  beforeEach(() => {
    autoConfirmChoice = 'confirm';
    stopConfirmWatch?.();
    const store = useConfirmChoyStore();
    stopConfirmWatch = watch(
      () => store.open,
      open => {
        if (!open) return;
        const choice = autoConfirmChoice;
        queueMicrotask(() => resolveConfirmChoy(choice));
      }
    );
    ChoyMessage.error = fnRecorder(() => {}) as typeof ChoyMessage.error;
    ChoyMessage.warning = fnRecorder(() => {}) as typeof ChoyMessage.warning;
    ChoyMessage.info = fnRecorder(() => {}) as typeof ChoyMessage.info;
  });

  afterEach(() => {
    stopConfirmWatch?.();
    stopConfirmWatch = undefined;
    if (useConfirmChoyStore().open) resolveConfirmChoy('dismiss');
    ChoyMessage.error = origError;
    ChoyMessage.warning = origWarn;
    ChoyMessage.info = origInfo;
  });

  test('merges conditions and selections accumulatively and clears with null/empty', async () => {
    const agg = useOnchangeAggregation();
    await agg.afterFlushHandler({
      draft: {},
      changed: ['State'],
      result: {
        condition: [{ field: 'State', condition: [['=', 'open']] }],
        selection: [{ field: 'State', selection: ['open', 'done'], disabled: ['done'] }],
      },
    } as any);
    expect(agg.lastOnchangeResult.value?.condition).toEqual([
      { field: 'State', condition: [['=', 'open']] },
    ]);
    expect(agg.lastOnchangeResult.value?.selection).toEqual([
      { field: 'State', selection: ['open', 'done'], disabled: ['done'] },
    ]);

    await agg.afterFlushHandler({
      draft: {},
      changed: ['State'],
      result: {
        condition: [
          { field: 'State', condition: null },
          { field: 'bad' },
          null,
        ],
        selection: [
          { field: 'State', selection: [] },
          { field: 'Priority', selection: ['high'] },
        ],
      },
    } as any);
    expect(agg.lastOnchangeResult.value?.condition).toEqual([]);
    expect(agg.lastOnchangeResult.value?.selection).toEqual([
      { field: 'Priority', selection: ['high'], disabled: undefined },
    ]);
  });

  test('maps field errors with nested aliases and clears stale keys on changed', async () => {
    const agg = useOnchangeAggregation({ showMessages: false });
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        messages: [
          {
            level: 'error',
            field: 'Lines(id=L1).Amount',
            message: 'too large',
          },
          { level: 'warn', field: 'Name', message: 'soft' },
          { level: 'error', message: 'global' },
        ],
      },
    } as any);
    expect(agg.fieldErrors.value.get('Lines(id=L1).Amount')).toBe('too large');
    expect([...agg.fieldErrors.value.keys()]).toEqual(['Lines(id=L1).Amount']);
    expect(agg.fieldErrors.value.has('Name')).toBe(false);

    await agg.afterFlushHandler({
      draft: {},
      changed: ['Lines(id=L1).Amount'],
      result: { messages: [] },
    } as any);
    expect(agg.fieldErrors.value.has('Lines(id=L1).Amount')).toBe(false);
  });

  test('showMessages false still merges but skips toast and confirm', async () => {
    const confirmStore = useConfirmChoyStore();
    let confirmOpened = false;
    const stopOpenWatch = watch(
      () => confirmStore.open,
      open => {
        if (open) confirmOpened = true;
      }
    );
    const agg = useOnchangeAggregation({ showMessages: false });
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        condition: [{ field: 'X', condition: true }],
        messages: [
          { level: 'error', message: 'boom', blocking: true },
          { level: 'warn', message: 'soft' },
        ],
      },
    } as any);
    expect(agg.lastOnchangeResult.value?.condition).toEqual([{ field: 'X', condition: true }]);
    expect((ChoyMessage.error as any).calls.length).toBe(0);
    expect((ChoyMessage.warning as any).calls.length).toBe(0);
    expect((ChoyMessage.info as any).calls.length).toBe(0);
    expect(confirmOpened).toBe(false);
    expect(confirmStore.open).toBe(false);
    stopOpenWatch();
  });

  test('blocking cancel surfaces info toast; confirm returns without toast', async () => {
    const agg = useOnchangeAggregation();
    autoConfirmChoice = 'cancel';
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        messages: [{ level: 'info', message: 'Please confirm', blocking: true, title: 'Hold' }],
      },
    } as any);
    await flushPromises();
    expect((ChoyMessage.info as any).calls.length).toBeGreaterThan(0);
    expect(String((ChoyMessage.info as any).calls[0]?.[0] || '')).toMatch(/cancelled/i);

    autoConfirmChoice = 'confirm';
    const before = (ChoyMessage.info as any).calls.length;
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        messages: [{ level: 'info', message: 'ok to proceed', blocking: true }],
      },
    } as any);
    await flushPromises();
    expect((ChoyMessage.info as any).calls.length).toBe(before);
  });

  test('prefers unscoped error toast over warn/info; field warn uses toast only', async () => {
    const agg = useOnchangeAggregation();
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        messages: [
          { level: 'error', field: 'Name', message: 'inline' },
          { level: 'error', message: 'global-error' },
          { level: 'warn', message: 'ignored-warn' },
        ],
      },
    } as any);
    expect(agg.fieldErrors.value.get('Name')).toBe('inline');
    expect((ChoyMessage.error as any).calls.map((c: unknown[]) => c[0])).toContain('global-error');
    expect((ChoyMessage.warning as any).calls.length).toBe(0);

    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        messages: [{ level: 'warn', field: 'Qty', message: 'low' }],
      },
    } as any);
    expect(agg.fieldErrors.value.has('Qty')).toBe(false);
    expect((ChoyMessage.warning as any).calls[0]?.[0]).toBe('Qty: low');
  });

  test('reset clears last result and field errors', async () => {
    const agg = useOnchangeAggregation({ showMessages: false });
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        condition: [{ field: 'A', condition: 1 }],
        messages: [{ level: 'error', field: 'A', message: 'bad' }],
      },
    } as any);
    expect(agg.lastOnchangeResult.value).toBeTruthy();
    expect(agg.fieldErrors.value.size).toBeGreaterThan(0);
    agg.reset();
    expect(agg.lastOnchangeResult.value).toBeNull();
    expect(agg.fieldErrors.value.size).toBe(0);
  });

  test('expandLastLevelAliases covers id, index, and bare nested paths via errors', async () => {
    const agg = useOnchangeAggregation({ showMessages: false });
    await agg.afterFlushHandler({
      draft: {},
      changed: [],
      result: {
        messages: [
          { level: 'error', field: 'Lines[0].Amount', message: 'idx' },
          { level: 'error', field: 'Lines(id=L1).Amount', message: 'id' },
          { level: 'error', field: 'Lines.Amount', message: 'bare' },
          { level: 'error', field: 'Amount', message: 'leaf-only' },
        ],
      },
    } as any);
    expect(agg.fieldErrors.value.get('Lines[0].Amount')).toBe('idx');
    expect(agg.fieldErrors.value.get('Lines(id=L1).Amount')).toBe('id');
    expect(agg.fieldErrors.value.get('Lines.Amount')).toBe('bare');
    expect(agg.fieldErrors.value.get('Amount')).toBe('leaf-only');
    expect([...agg.fieldErrors.value.keys()].sort()).toEqual(
      ['Amount', 'Lines.Amount', 'Lines(id=L1).Amount', 'Lines[0].Amount'].sort()
    );
  });
});
