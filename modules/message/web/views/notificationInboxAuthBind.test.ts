// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearInboxAuthOnBindError,
  discardStaleInboxAuthBind,
  teardownNotificationInboxAuthBinding,
  type InboxAuthSubscribeHandle,
} from './notificationInboxAuthBind';

test('discardStaleInboxAuthBind is a no-op when generation still matches', () => {
  const subscribe: InboxAuthSubscribeHandle = { stop: () => undefined };
  let deactivated = false;
  discardStaleInboxAuthBind(2, 2, subscribe, () => {
    deactivated = true;
  });
  expect(subscribe.stop).toBeDefined();
  expect(deactivated).toBe(false);
});

test('discardStaleInboxAuthBind tears down when generation is stale', () => {
  let stopped = false;
  const subscribe: InboxAuthSubscribeHandle = {
    stop: () => {
      stopped = true;
    },
  };
  let deactivated = false;
  discardStaleInboxAuthBind(1, 2, subscribe, () => {
    deactivated = true;
  });
  expect(stopped).toBe(true);
  expect(subscribe.stop).toBeUndefined();
  expect(deactivated).toBe(true);
});

test('clearInboxAuthOnBindError clears auth only when generation still matches', () => {
  let cleared = false;
  clearInboxAuthOnBindError(2, 2, () => {
    cleared = true;
  });
  expect(cleared).toBe(true);

  cleared = false;
  clearInboxAuthOnBindError(1, 2, () => {
    cleared = true;
  });
  expect(cleared).toBe(false);
});

test('teardownNotificationInboxAuthBinding stops subscription and deactivates', () => {
  let generation = 0;
  let stopped = false;
  const subscribe: InboxAuthSubscribeHandle = {
    stop: () => {
      stopped = true;
    },
  };
  let deactivated = false;
  teardownNotificationInboxAuthBinding({
    bumpGeneration: () => {
      generation += 1;
    },
    subscribe,
    deactivate: () => {
      deactivated = true;
    },
  });
  expect(generation).toBe(1);
  expect(stopped).toBe(true);
  expect(subscribe.stop).toBeUndefined();
  expect(deactivated).toBe(true);
});