// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearInboxAuthOnBindError,
  discardStaleInboxAuthBind,
  teardownNotificationInboxAuthBinding,
} from './notificationInboxAuthBind';

test('discardStaleInboxAuthBind is a no-op when generation still matches', () => {
  let cleared = false;
  let stopped = false;
  let deactivated = false;
  discardStaleInboxAuthBind(
    2,
    2,
    () => {
      stopped = true;
    },
    () => {
      cleared = true;
    },
    () => {
      deactivated = true;
    }
  );
  expect(stopped).toBe(false);
  expect(cleared).toBe(false);
  expect(deactivated).toBe(false);
});

test('discardStaleInboxAuthBind tears down when generation is stale', () => {
  let cleared = false;
  let stopped = false;
  let deactivated = false;
  discardStaleInboxAuthBind(
    1,
    2,
    () => {
      stopped = true;
    },
    () => {
      cleared = true;
    },
    () => {
      deactivated = true;
    }
  );
  expect(stopped).toBe(true);
  expect(cleared).toBe(true);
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
  let cleared = false;
  let deactivated = false;
  teardownNotificationInboxAuthBinding({
    bumpGeneration: () => {
      generation += 1;
    },
    stopAuthSubscribe: () => {
      stopped = true;
    },
    clearSubscribe: () => {
      cleared = true;
    },
    deactivate: () => {
      deactivated = true;
    },
  });
  expect(generation).toBe(1);
  expect(stopped).toBe(true);
  expect(cleared).toBe(true);
  expect(deactivated).toBe(true);
});