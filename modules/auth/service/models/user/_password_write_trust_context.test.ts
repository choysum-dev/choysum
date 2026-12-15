// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { withContext } from '@/core/service/api/context';
import {
  isServerTrustedPasswordWrite,
  readTrustedPasswordHashForCreate,
  withTrustedPasswordHashForCreate,
  withTrustPasswordWrite,
} from './_password_write_trust_context';

function withoutRequestContext(run: () => Promise<void>): Promise<void> {
  const prevRoot = (globalThis as any).$choysum;
  const root: Record<string, unknown> = prevRoot && typeof prevRoot === 'object' ? { ...prevRoot } : {};
  delete root.request;
  delete (root as { req?: unknown }).req;
  (globalThis as any).$choysum = root;
  return run().finally(() => {
    if (prevRoot === undefined) delete (globalThis as any).$choysum;
    else (globalThis as any).$choysum = prevRoot;
  });
}

test('isServerTrustedPasswordWrite: false outside trust wrapper', async () => {
  await withContext({} as any, async () => {
    expect(isServerTrustedPasswordWrite()).toBe(false);
  });
});

test('withTrustPasswordWrite: sets and clears trust depth on request', async () => {
  await withContext({} as any, async () => {
    expect(isServerTrustedPasswordWrite()).toBe(false);
    await withTrustPasswordWrite(async () => {
      expect(isServerTrustedPasswordWrite()).toBe(true);
    });
    expect(isServerTrustedPasswordWrite()).toBe(false);
  });
});

test('withTrustPasswordWrite: nested calls decrement depth before clearing', async () => {
  await withContext({} as any, async () => {
    await withTrustPasswordWrite(async () => {
      await withTrustPasswordWrite(async () => {
        expect(isServerTrustedPasswordWrite()).toBe(true);
      });
      expect(isServerTrustedPasswordWrite()).toBe(true);
    });
    expect(isServerTrustedPasswordWrite()).toBe(false);
  });
});

test('withTrustPasswordWrite: no request context still runs callback', async () => {
  await withoutRequestContext(async () => {
    const value = await withTrustPasswordWrite(async () => 'ok');
    expect(value).toBe('ok');
    expect(isServerTrustedPasswordWrite()).toBe(false);
  });
});

test('withTrustedPasswordHashForCreate: exposes hash only inside wrapper', async () => {
  await withContext({} as any, async () => {
    const hash = '$2a$10$fixture.hash.trust.context';
    await withTrustedPasswordHashForCreate(hash, async () => {
      expect(readTrustedPasswordHashForCreate()).toBe(hash);
    });
    expect(readTrustedPasswordHashForCreate()).toBe('');
  });
});

test('withTrustedPasswordHashForCreate: restores outer hash after inner nested call', async () => {
  await withContext({} as any, async () => {
    const outer = '$2a$10$outer.hash';
    const inner = '$2a$10$inner.hash';
    await withTrustedPasswordHashForCreate(outer, async () => {
      await withTrustedPasswordHashForCreate(inner, async () => {
        expect(readTrustedPasswordHashForCreate()).toBe(inner);
      });
      expect(readTrustedPasswordHashForCreate()).toBe(outer);
    });
  });
});

test('withTrustedPasswordHashForCreate: no request context still runs callback', async () => {
  await withoutRequestContext(async () => {
    const value = await withTrustedPasswordHashForCreate('$2a$10$ignored', async () => 'done');
    expect(value).toBe('done');
    expect(readTrustedPasswordHashForCreate()).toBe('');
  });
});