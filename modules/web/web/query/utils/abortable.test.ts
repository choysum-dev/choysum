// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Code, ConnectError } from '@connectrpc/connect';
import {
  CancellationError,
  createAbortableRequests,
  isCancellation,
} from './abortable';

test('isCancellation: recognizes CancellationError, AbortError, and Connect canceled', () => {
  expect(isCancellation(new CancellationError())).toBe(true);
  expect(isCancellation({ name: 'AbortError' })).toBe(true);
  expect(isCancellation({ code: 'ABORT_ERR' })).toBe(true);
  expect(isCancellation(new ConnectError('canceled', Code.Canceled))).toBe(true);
  expect(isCancellation(new Error('nope'))).toBe(false);
});

test('createAbortableRequests: superseded execute rejects with CancellationError', async () => {
  const { execute } = createAbortableRequests();
  let releaseFirst: (() => void) | undefined;
  const gate = new Promise<void>(res => {
    releaseFirst = res;
  });
  const p1 = execute('k', async () => {
    await gate;
    return 'first';
  });
  // expectRejects is provided by the QuickJS choysumtest harness.
  const p1Rejects = expectRejects(p1, /Superseded/);
  const p2 = execute('k', async () => 'second');
  releaseFirst?.();
  await p1Rejects;
  expect(await p2).toBe('second');
});

test('createAbortableRequests: cancel aborts inflight execute', async () => {
  const { execute, cancel } = createAbortableRequests();
  const pending = execute('x', async signal => {
    await new Promise<void>((_resolve, reject) => {
      if (signal.aborted) {
        reject(new CancellationError());
        return;
      }
      signal.addEventListener(
        'abort',
        () => {
          reject(new CancellationError());
        },
        { once: true }
      );
    });
    return 'never';
  });
  const pendingRejects = expectRejects(pending, 'Operation canceled');
  cancel('x');
  await pendingRejects;
});
