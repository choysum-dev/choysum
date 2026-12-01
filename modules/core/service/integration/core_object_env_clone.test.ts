// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import Decimal from 'decimal.js';
import { deepClonePreserve } from '@/core/utils/clone';
import {
  getRuntimeComputeAuditBucketValue,
  getRuntimeEnv,
  getRuntimeEnvBoolean,
  getRuntimeEnvFlag,
  getRuntimeEnvValue,
  getRuntimeGlobalPoolValue,
  getRuntimeGlobalRecord,
  getRuntimeIntlApi,
  getRuntimeOnchangeFlagOverridesValue,
  parseRuntimeEnvBoolean,
  resolveRuntimeEnvFlag,
  setRuntimeComputeAuditBucketValue,
  setRuntimeGlobalPoolValue,
  setRuntimeGlobalValue,
} from '@/core/utils/env';
import {
  asObjectRecord,
  asRuntimeCarrier,
  getOwnValue,
  hasOwnKey,
  isObjectRecord,
  isStringNumberEnvelope,
} from '@/core/utils/object';

test('object utils: isObjectRecord accepts plain objects and Object.create(null)', () => {
  expect(isObjectRecord({ a: 1 })).toBe(true);
  expect(isObjectRecord(Object.create(null))).toBe(true);
  expect(isObjectRecord(null)).toBe(false);
  expect(isObjectRecord(undefined)).toBe(false);
  expect(isObjectRecord('x')).toBe(false);
  expect(isObjectRecord(new Date())).toBe(false);
  expect(isObjectRecord([])).toBe(false);
  class Box {
    v = 1;
  }
  expect(isObjectRecord(new Box())).toBe(false);
});

test('object utils: asObjectRecord and asRuntimeCarrier cover non-plain carriers', () => {
  expect(asObjectRecord({ ok: true })).toEqual({ ok: true });
  expect(asObjectRecord(null)).toBeUndefined();
  expect(asObjectRecord(42)).toBeUndefined();
  // Arrays and Date are object-like carriers for asObjectRecord.
  expect(Array.isArray(asObjectRecord([1]))).toBe(true);
  expect(asObjectRecord(new Date())).toBeInstanceOf(Date);

  expect(asRuntimeCarrier(null)).toBeUndefined();
  expect(asRuntimeCarrier(1)).toBeUndefined();
  expect(asRuntimeCarrier({ k: 1 })).toEqual({ k: 1 });
  const fn = function tagged() {};
  // Function values are valid runtime carriers; compare by identity.
  expect(asRuntimeCarrier(fn) === (fn as unknown)).toBe(true);
});

test('object utils: hasOwnKey / getOwnValue / isStringNumberEnvelope', () => {
  const record = Object.create(null) as Record<string, unknown>;
  record.own = 1;
  Object.setPrototypeOf(record, { proto: 2 });
  expect(hasOwnKey(record, 'own')).toBe(true);
  expect(hasOwnKey(record, 'proto')).toBe(false);
  expect(getOwnValue(record, 'own')).toBe(1);
  expect(getOwnValue(record, 'proto')).toBeUndefined();

  expect(isStringNumberEnvelope({ value: '1' }, 'value')).toBe(true);
  expect(isStringNumberEnvelope({ value: 2 }, 'value')).toBe(true);
  expect(isStringNumberEnvelope({ value: true }, 'value')).toBe(false);
  expect(isStringNumberEnvelope({ other: 1 }, 'value')).toBe(false);
  expect(isStringNumberEnvelope(null, 'value')).toBe(false);
});

test('env utils: resolveRuntimeEnvFlag and parseRuntimeEnvBoolean edge cases', () => {
  expect(resolveRuntimeEnvFlag(true, false)).toBe(true);
  expect(resolveRuntimeEnvFlag(false, true)).toBe(false);
  // Compatibility: only explicit "false" disables string flags.
  expect(resolveRuntimeEnvFlag('false', true)).toBe(false);
  expect(resolveRuntimeEnvFlag(' FALSE ', true)).toBe(false);
  expect(resolveRuntimeEnvFlag('0', false)).toBe(true);
  expect(resolveRuntimeEnvFlag('off', false)).toBe(true);
  expect(resolveRuntimeEnvFlag(undefined, true)).toBe(true);
  expect(resolveRuntimeEnvFlag(1, false)).toBe(false);

  expect(parseRuntimeEnvBoolean(true)).toBe(true);
  expect(parseRuntimeEnvBoolean(false)).toBe(false);
  expect(parseRuntimeEnvBoolean(1)).toBeUndefined();
  expect(parseRuntimeEnvBoolean('')).toBeUndefined();
  expect(parseRuntimeEnvBoolean('   ')).toBeUndefined();
  expect(parseRuntimeEnvBoolean('maybe')).toBeUndefined();
  expect(parseRuntimeEnvBoolean('true')).toBe(true);
  expect(parseRuntimeEnvBoolean('1')).toBe(true);
  expect(parseRuntimeEnvBoolean('yes')).toBe(true);
  expect(parseRuntimeEnvBoolean('on')).toBe(true);
  expect(parseRuntimeEnvBoolean('false')).toBe(false);
  expect(parseRuntimeEnvBoolean('0')).toBe(false);
  expect(parseRuntimeEnvBoolean('no')).toBe(false);
  expect(parseRuntimeEnvBoolean('off')).toBe(false);
});

test('env utils: global bag helpers and Intl guard', () => {
  const root = getRuntimeGlobalRecord();
  const prevPool = getRuntimeGlobalPoolValue();
  const prevAudit = getRuntimeComputeAuditBucketValue();
  const prevOnchange = getRuntimeOnchangeFlagOverridesValue();
  const prevIntl = root.Intl;
  const bagKey = '__CHOYSUM_RUNTIME_ENV__';
  const prevBag = root[bagKey];
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const prevMetaEnv = metaEnv ? metaEnv.CHOYSUM_ENV : undefined;

  try {
    setRuntimeGlobalPoolValue({ size: 3 });
    expect(getRuntimeGlobalPoolValue()).toEqual({ size: 3 });

    setRuntimeComputeAuditBucketValue({ hits: 1 });
    expect(getRuntimeComputeAuditBucketValue()).toEqual({ hits: 1 });

    setRuntimeGlobalValue('__CHOYSUM_TEST_ONCHANGE_FLAGS__', { skip: true });
    expect(getRuntimeOnchangeFlagOverridesValue()).toEqual({ skip: true });

    if (metaEnv) delete metaEnv.CHOYSUM_ENV;
    root[bagKey] = { CHOYSUM_ENV: 'unit-test-bag' };
    expect(getRuntimeEnv().CHOYSUM_ENV).toBe('unit-test-bag');
    // With import.meta cleared, getRuntimeEnvValue must resolve the bag value.
    expect(getRuntimeEnvValue('CHOYSUM_ENV')).toBe('unit-test-bag');

    root.Intl = undefined;
    expect(getRuntimeIntlApi()).toBeUndefined();
    root.Intl = { DateTimeFormat: 'not-a-function' };
    expect(getRuntimeIntlApi()).toBeUndefined();
    root.Intl = { DateTimeFormat: function FakeDTF() {} };
    expect(typeof getRuntimeIntlApi()?.DateTimeFormat).toBe('function');
  } finally {
    setRuntimeGlobalPoolValue(prevPool);
    setRuntimeComputeAuditBucketValue(prevAudit);
    if (prevOnchange === undefined) delete root['__CHOYSUM_TEST_ONCHANGE_FLAGS__'];
    else setRuntimeGlobalValue('__CHOYSUM_TEST_ONCHANGE_FLAGS__', prevOnchange);
    root.Intl = prevIntl;
    if (prevBag === undefined) delete root[bagKey];
    else root[bagKey] = prevBag;
    if (metaEnv) {
      if (prevMetaEnv === undefined) delete metaEnv.CHOYSUM_ENV;
      else metaEnv.CHOYSUM_ENV = prevMetaEnv;
    }
  }
});

test('env utils: getRuntimeEnvFlag / getRuntimeEnvBoolean read bag values', () => {
  const root = getRuntimeGlobalRecord();
  const primaryBagKey = '__CHOYSUM_RUNTIME_ENV__';
  const secondaryBagKey = '__CHOYSUM_ENV__';
  const prevPrimary = root[primaryBagKey];
  const prevSecondary = root[secondaryBagKey];
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const metaKeys = [
    'CHOYSUM_SOFT_DELETE_ENABLED',
    'CHOYSUM_AUTHZ_DECISION_LOG',
    'CHOYSUM_AUTHZ_DECISION_AUDIT_ENABLED',
  ] as const;
  const prevMeta = metaEnv
    ? Object.fromEntries(metaKeys.map(k => [k, metaEnv[k]]))
    : undefined;

  try {
    // Clear import.meta and the secondary bag so the primary runtime bag is the source of truth.
    if (metaEnv) {
      for (const k of metaKeys) delete metaEnv[k];
    }
    delete root[secondaryBagKey];
    root[primaryBagKey] = {
      CHOYSUM_SOFT_DELETE_ENABLED: 'false',
      CHOYSUM_AUTHZ_DECISION_LOG: 'yes',
      CHOYSUM_AUTHZ_DECISION_AUDIT_ENABLED: 'maybe',
    };

    expect(getRuntimeEnvValue('CHOYSUM_SOFT_DELETE_ENABLED')).toBe('false');
    expect(getRuntimeEnvFlag('CHOYSUM_SOFT_DELETE_ENABLED', true)).toBe(false);
    expect(getRuntimeEnvValue('CHOYSUM_AUTHZ_DECISION_AUDIT_ENABLED')).toBe('maybe');
    expect(getRuntimeEnvBoolean('CHOYSUM_AUTHZ_DECISION_AUDIT_ENABLED')).toBeUndefined();
    expect(getRuntimeEnvValue('CHOYSUM_AUTHZ_DECISION_LOG')).toBe('yes');
    expect(getRuntimeEnvBoolean('CHOYSUM_AUTHZ_DECISION_LOG')).toBe(true);
  } finally {
    if (prevPrimary === undefined) delete root[primaryBagKey];
    else root[primaryBagKey] = prevPrimary;
    if (prevSecondary === undefined) delete root[secondaryBagKey];
    else root[secondaryBagKey] = prevSecondary;
    if (metaEnv && prevMeta) {
      for (const k of metaKeys) {
        if (prevMeta[k] === undefined) delete metaEnv[k];
        else metaEnv[k] = prevMeta[k];
      }
    }
  }
});

test('clone utils: deepClonePreserve handles primitives, Date, Map, Set, and cycles', () => {
  expect(deepClonePreserve(null)).toBeNull();
  expect(deepClonePreserve(undefined)).toBeUndefined();
  expect(deepClonePreserve(7)).toBe(7);
  expect(deepClonePreserve('x')).toBe('x');

  const d = new Date('2026-01-02T03:04:05.000Z');
  const dClone = deepClonePreserve(d);
  expect(dClone).not.toBe(d);
  expect(dClone.getTime()).toBe(d.getTime());

  const map = new Map<unknown, unknown>([['a', 1], [{ nested: true }, 2]]);
  const mapClone = deepClonePreserve(map);
  expect(mapClone).not.toBe(map);
  expect(mapClone.get('a')).toBe(1);
  expect([...mapClone.keys()].some(k => typeof k === 'object' && k !== null)).toBe(true);

  const set = new Set([1, { v: 2 }]);
  const setClone = deepClonePreserve(set);
  expect(setClone).not.toBe(set);
  expect(setClone.has(1)).toBe(true);

  const cycle: Record<string, unknown> = { a: 1 };
  cycle.self = cycle;
  const cycleClone = deepClonePreserve(cycle);
  expect(cycleClone).not.toBe(cycle);
  expect(cycleClone.self).toBe(cycleClone);
  expect(cycleClone.a).toBe(1);

  const nestedObj = { inner: { v: 1 }, arr: [1, 2] };
  const nestedObjClone = deepClonePreserve(nestedObj);
  expect(nestedObjClone).not.toBe(nestedObj);
  expect(nestedObjClone.inner).not.toBe(nestedObj.inner);
  expect(nestedObjClone.arr).not.toBe(nestedObj.arr);
  expect(nestedObjClone).toEqual(nestedObj);
});

test('clone utils: deepClonePreserve reconstructs Decimal and Decimal leak shapes', () => {
  const decimal = new Decimal('12.30');
  const decimalClone = deepClonePreserve(decimal);
  expect(decimalClone).not.toBe(decimal);
  expect(decimalClone.toString()).toBe(decimal.toString());

  const leak: { s: number; e: number; d: number[] } = { s: 1, e: 0, d: [123] };
  const leakClone = deepClonePreserve(leak as unknown) as Decimal;
  expect(leakClone === (leak as unknown)).toBe(false);
  expect(typeof leakClone.toString).toBe('function');
  // Decimal.js internal {s,e,d}: e=0 with d=[123] reconstructs to 1.23.
  expect(leakClone.toString()).toBe('1.23');

  const nested: { amount: Decimal; items: unknown[] } = {
    amount: decimal,
    items: [leak, { ok: true }],
  };
  const nestedClone = deepClonePreserve(nested);
  expect(nestedClone.amount).not.toBe(decimal);
  expect(nestedClone.amount.toString()).toBe('12.3');
  expect(nestedClone.items[1]).toEqual({ ok: true });
});
