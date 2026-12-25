// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { getRuntimeComputeAuditBucketValue, getRuntimeEnvBoolean, setRuntimeComputeAuditBucketValue } from '@/core/utils/env';
import { asObjectRecord } from '@/core/utils/object';
import type { ObjectRecord } from '../../../utils/types';
import { getCurrentReq, getOrInitReqServiceState } from '../../runtime/context';
import { isInstallModeContext, isSudoContext, withRecordRuleAndFieldRuleBypass } from '../repository/authz';

export type ModelSudoOptions = {
  hint?: string;
  skipCompany?: boolean;
};

type SudoAuditEntry = {
  version: 1;
  source: 'sudo';
  at: string;
  hint?: string;
};

type SudoAuditBucket = { sudoHits: SudoAuditEntry[] };

function ensureSudoHits(carrier: ObjectRecord): SudoAuditBucket {
  if (!Array.isArray(carrier.sudoHits)) carrier.sudoHits = [];
  return carrier as SudoAuditBucket;
}

/**
 * Prefer request-scoped service state so sudoHits do not accumulate across requests.
 * Fall back to the process global bucket when no req is available (scripts / D10).
 */
function resolveSudoAuditBucket(): SudoAuditBucket {
  const state = asObjectRecord(getOrInitReqServiceState(getCurrentReq()));
  if (state) return ensureSudoHits(state);

  const bucketRecord = asObjectRecord(getRuntimeComputeAuditBucketValue());
  const bucket: ObjectRecord = bucketRecord ?? {};
  const resolved = ensureSudoHits(bucket);
  setRuntimeComputeAuditBucketValue(bucket);
  return resolved;
}

function sudoAuditEnabled(): boolean {
  // Default on; set CHOYSUM_SUDO_AUDIT_ENABLED=false to disable.
  return getRuntimeEnvBoolean('CHOYSUM_SUDO_AUDIT_ENABLED') ?? true;
}

/**
 * Records a sudo enter audit hit (once per Model.sudo call, including nested).
 */
export function recordSudoEnterAudit(hint?: string): void {
  if (!sudoAuditEnabled()) return;
  const bucket = resolveSudoAuditBucket();
  const entry: SudoAuditEntry = {
    version: 1,
    source: 'sudo',
    at: new Date().toISOString(),
  };
  const normalizedHint = String(hint || '').trim();
  if (normalizedHint) entry.hint = normalizedHint;
  bucket.sudoHits.push(entry);
}

function isPromiseLike<T = unknown>(value: unknown): value is Promise<T> {
  return !!value && typeof (value as { then?: unknown }).then === 'function';
}

function skipCompanyAllowed(): boolean {
  return isSudoContext() || isInstallModeContext();
}

/**
 * Temporarily sets req.companyMode=skip for the duration of `fn`.
 * Restores the previous value after sync or async completion.
 */
function withCompanyModeSkip<R>(fn: () => R): R {
  const req = asObjectRecord(getCurrentReq());
  if (!req) {
    throw new Error('sudo skipCompany requires a request context');
  }
  const hadCompanyMode = Object.prototype.hasOwnProperty.call(req, 'companyMode');
  const prevCompanyMode = req.companyMode;
  req.companyMode = 'skip';
  const restore = () => {
    if (hadCompanyMode) req.companyMode = prevCompanyMode;
    else delete req.companyMode;
  };
  try {
    const result = fn();
    if (isPromiseLike(result)) {
      return Promise.resolve(result).finally(restore) as unknown as R;
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

/**
 * Runs `fn` with RecordRule + FieldRule bypass (company scope retained by default).
 * `opts.skipCompany` is allowed only in ctx.sudo or install_mode and skips the company layer.
 * Sync and async `fn` are both supported for compute read paths.
 */
export function withModelSudo<R>(fn: () => R, opts?: ModelSudoOptions): R {
  recordSudoEnterAudit(opts?.hint);
  const run = () => withRecordRuleAndFieldRuleBypass(fn);
  if (opts?.skipCompany !== true) {
    return run();
  }
  if (!skipCompanyAllowed()) {
    throw new Error('sudo skipCompany is only allowed in sudo or install_mode context');
  }
  return withCompanyModeSkip(run);
}
