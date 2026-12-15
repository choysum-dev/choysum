// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import User from '@/auth/service/models/user/user';
import { ensureRequestContext, resetRequestContext } from '@/auth/service/tests/_request_context_fixtures';

test('User.GetRecordRuleCondition: fail-closed without identity', async () => {
  resetRequestContext();
  const env = await User.GetRecordRuleCondition({ Model: 'auth.User', Op: 'read' });
  expect(env).toEqual({ kind: 'false', reason: 'missing_identity_user_id' });
});

test('User.GetRecordRuleCondition: rejects invalid model and op', async () => {
  resetRequestContext();
  const jsCtx = ensureRequestContext();
  if (!jsCtx.identity) jsCtx.identity = {};
  jsCtx.identity.userId = 'u-display-edge';

  expect(await User.GetRecordRuleCondition({ Model: '', Op: 'read' })).toEqual({
    kind: 'false',
    reason: 'missing_model',
  });
  expect(await User.GetRecordRuleCondition({ Model: 'not-a-model', Op: 'read' })).toEqual({
    kind: 'false',
    reason: 'invalid_model_full_name',
  });
  expect(await User.GetRecordRuleCondition({ Model: 'auth.User', Op: 'bogus' as any })).toEqual({
    kind: 'false',
    reason: 'invalid_op',
  });
});

test('User.GetFieldRuleSpec: rejects calls without identity', async () => {
  resetRequestContext();
  let missingIdentity: unknown;
  try {
    await User.GetFieldRuleSpec('auth.User');
  } catch (e) {
    missingIdentity = e;
  }
  expect(missingIdentity).toBeDefined();
  expect(String((missingIdentity as { message?: string })?.message || '')).toMatch(
    /Missing identity|Failed to compute field rule spec/i,
  );
});