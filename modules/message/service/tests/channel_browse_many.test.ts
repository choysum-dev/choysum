// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Channel from '../models/channel';

test('Channel BrowseMany skips membership scope under recordRuleMode=skip', async () => {
  const root: any = (globalThis as any).$choysum ?? {};
  if (!root.request) root.request = {};
  if (!root.request.context) root.request.context = {};
  const jsCtx = root.request.context;
  if (!jsCtx.req) jsCtx.req = {};
  const previous = jsCtx.req.recordRuleMode;
  jsCtx.req.recordRuleMode = 'skip';
  (globalThis as any).$choysum = root;
  try {
    const rows = await Channel.BrowseMany([], ['Id'] as any);
    expect(Array.isArray(rows)).toBe(true);
  } finally {
    jsCtx.req.recordRuleMode = previous;
  }
});
