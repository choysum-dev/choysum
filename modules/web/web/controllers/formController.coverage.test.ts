// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createFormController } from './formController';
import { handoffCache } from '@/web/web/query/utils/handoff';
import { asyncFnRecorder, fnRecorder } from '@/web/web/__tests__/mountApp';

test('formController > beginDisplay awaits field selection when export is empty', async () => {
  const awaitFieldSelection = asyncFnRecorder(async () => undefined);
  const exportFieldSelection = fnRecorder(() => [] as string[]);
  const execute = asyncFnRecorder(async () => ({
    kind: 'search',
    rows: [{ kind: 'record', key: '1', payload: { Id: '1', Name: 'n' }, raw: {} }],
    total: 1,
    ts: Date.now(),
  }));
  const store = {
    fullModelName: 'demo.Widget',
    storeId: 'demo.Widget',
    metadata: { fields: { Name: { type: 'varchar' } } },
    state: {},
    getContext: () => ({}),
  } as any;

  const controller = createFormController(store, {
    awaitFieldSelection: awaitFieldSelection as any,
    exportFieldSelection: exportFieldSelection as any,
    buildBrowseContext: (() => ({ model: 'demo.Widget', shape: 'browse', queryState: {} })) as any,
    buildPlan: (() => ({ main: { kind: 'browse', hash: 'h' } })) as any,
    execute: execute as any,
    flashRead: (() => undefined) as any,
  });

  await controller.beginDisplay('1');

  expect(exportFieldSelection.calls.length).toBeGreaterThan(0);
  expect(awaitFieldSelection.calls.length).toBe(1);
  expect(execute.calls.length).toBe(1);
  expect(typeof (execute.calls[0]?.[3] as any)?.createModelStore).toBe('function');
  expect(controller.vm.original).toMatchObject({ Id: '1', Name: 'n' });
});

test('formController > create submit uses default handoff cache', async () => {
  handoffCache.clear();
  const Create = asyncFnRecorder(async () => ({ Id: 'new-1', Name: 'created' }));
  const store = {
    fullModelName: 'demo.Widget',
    storeId: 'demo.Widget',
    metadata: { fields: { Name: { type: 'varchar' } } },
    state: {},
    getContext: () => ({}),
    Create,
  } as any;

  const controller = createFormController(store, {
    exportFieldSelection: (() => ['Name']) as any,
  });
  await controller.beginCreate({ Name: 'seed' });
  // Skip DefaultGet noise: force draft after beginCreate.
  controller.vm.draft = { Name: 'seed' } as any;

  await controller.submit();

  expect(Create.calls.length).toBe(1);
  expect(handoffCache.get('new-1')).toMatchObject({ Id: 'new-1', Name: 'created' });
  handoffCache.clear();
});

test('formController > remove runs under control loading and clears the record', async () => {
  const DeleteById = asyncFnRecorder(async () => ({ ok: true }));
  const store = {
    fullModelName: 'demo.Widget',
    storeId: 'demo.Widget',
    metadata: { fields: { Name: { type: 'varchar' } } },
    state: {},
    getContext: () => ({}),
    DeleteById,
  } as any;

  const controller = createFormController(store, {
    exportFieldSelection: (() => ['Name']) as any,
    flashRead: (() => ({ Id: 'del-1', Name: 'gone' })) as any,
  });
  await controller.beginDisplay('del-1');
  expect(controller.vm.original).toMatchObject({ Id: 'del-1' });

  const res = await controller.delete();
  expect(DeleteById.calls.length).toBe(1);
  expect(res).toEqual({ ok: true });
  expect(controller.vm.original).toBeNull();
  expect(controller.vm.draft).toBeNull();
});

test('formController > restore calls RestoreById then beginDisplay', async () => {
  const RestoreById = asyncFnRecorder(async () => 1);
  let flashPayload: Record<string, unknown> = {
    Id: 'rst-1',
    Name: 'gone',
    DeletedAt: '2024-01-01T00:00:00.000Z',
  };
  const store = {
    fullModelName: 'demo.Widget',
    storeId: 'demo.Widget',
    metadata: { fields: { Name: { type: 'varchar' }, DeletedAt: { type: 'datetime' } } },
    state: {},
    getContext: () => ({}),
    RestoreById,
  } as any;

  const controller = createFormController(store, {
    exportFieldSelection: (() => ['Name', 'DeletedAt']) as any,
    flashRead: (() => flashPayload) as any,
  });
  await controller.beginDisplay('rst-1');
  expect(controller.vm.original).toMatchObject({ Id: 'rst-1', DeletedAt: '2024-01-01T00:00:00.000Z' });

  flashPayload = { Id: 'rst-1', Name: 'alive', DeletedAt: null };
  const res = await controller.restore();
  expect(RestoreById.calls.length).toBe(1);
  expect(RestoreById.calls[0]?.[0]).toBe('rst-1');
  expect(res).toBe(1);
  expect(controller.vm.original).toMatchObject({ Id: 'rst-1', Name: 'alive', DeletedAt: null });
  expect(controller.vm.loading).toBe(false);
});

test('formController > restore no-ops without original Id and surfaces RestoreById errors', async () => {
  const RestoreById = asyncFnRecorder(async () => {
    throw new Error('restore denied');
  });
  const store = {
    fullModelName: 'demo.Widget',
    storeId: 'demo.Widget',
    metadata: { fields: { Name: { type: 'varchar' } } },
    state: {},
    getContext: () => ({}),
    RestoreById,
  } as any;

  const empty = createFormController(store, {
    exportFieldSelection: (() => ['Name']) as any,
  });
  expect(await empty.restore()).toBeNull();
  expect(RestoreById.calls.length).toBe(0);

  const controller = createFormController(store, {
    exportFieldSelection: (() => ['Name']) as any,
    flashRead: (() => ({ Id: 'bad-1', Name: 'x' })) as any,
  });
  await controller.beginDisplay('bad-1');
  let err: unknown;
  try {
    await controller.restore();
  } catch (e) {
    err = e;
  }
  expect(err instanceof Error).toBe(true);
  expect((err as Error).message).toBe('restore denied');
  expect(controller.vm.error).toBe(err);
  expect(controller.vm.loading).toBe(false);
});
