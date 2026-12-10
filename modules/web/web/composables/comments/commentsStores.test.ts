// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  getRecordEventStore,
  getFollowerStore,
  getMessageStore,
  getNotificationStore,
} from './commentsStores';
import { fnRecorder } from '@/web/web/__tests__/mountApp';

test('commentsStores resolves typed stores for message, audit, and notification models', () => {
  const createModelStore = fnRecorder((modelName: string) => ({ modelName }));
  const deps = { createModelStore: createModelStore as any };

  expect(getMessageStore(deps)).toEqual({ modelName: 'message.Message' });
  expect(getRecordEventStore(deps)).toEqual({ modelName: 'audit.RecordEvent' });
  expect(getFollowerStore(deps)).toEqual({ modelName: 'message.Follower' });
  expect(getNotificationStore(deps)).toEqual({ modelName: 'message.Notification' });
  expect(createModelStore.calls.map(call => call[0])).toEqual([
    'message.Message',
    'audit.RecordEvent',
    'message.Follower',
    'message.Notification',
  ]);
});

test('commentsStores uses the default registry factory when deps are omitted', () => {
  // FE unit host stubs the store registry factory, so the default path resolves instead of throwing.
  const store = getMessageStore();
  expect(store).toBeTruthy();
  expect(typeof store).toBe('object');
});
