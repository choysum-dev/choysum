// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

function registeredGcHook(): () => Promise<void> {
  const g = globalThis as any;
  const root =
    g.__choysum_hook_module_roots__?.document?.document ||
    g.document?.document ||
    {};
  const fn = root?.hook?.ensureAttachmentGcSchedule;
  if (typeof fn !== 'function') {
    throw new Error('ensureAttachmentGcSchedule is not registered');
  }
  return fn as () => Promise<void>;
}

test('ensureAttachmentGcSchedule requires an authenticated principal', async () => {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  const previous = jsCtx.identity;
  jsCtx.identity = {};
  (globalThis as any).$choysum = root;
  let threw = false;
  try {
    await registeredGcHook()();
  } catch (err) {
    threw = String(err).includes('authenticated principal');
  } finally {
    jsCtx.identity = previous;
  }
  expect(threw).toBe(true);
});
