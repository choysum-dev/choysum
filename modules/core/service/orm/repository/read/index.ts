// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export {
  createRepositoryConditionQueryDeps,
  createRepositoryReadConditionDeps,
  createRepositoryReadOrderDeps,
  createRepositoryReadQueryFacadeDeps,
  createRepositorySearchFacadeDeps,
  createRepositoryReadAggregateDeps,
  createRepositoryReadAggregateFacadeDeps,
} from './deps';
export { executeRepositorySearch } from './search';
export {
  peelManyToOneRefNestedSelection,
  peelRefNestedSelection,
  expandManyToOneRefSelection,
  expandRefSelection,
  REF_SELECTION_EXPAND_IN_CHUNK,
} from './ref_selection_expand';
export type { RefExpandEntry, RefExpandPlan, RefExpandDial } from './ref_selection_expand';
export { executeRepositoryReadGroup, executeRepositoryReadTotals, executeRepositoryReadGroupCount } from './read_aggregate';
export {
  buildRepositoryReadAggregateGroupExprs,
  buildRepositoryReadAggregateSelections,
  buildRepositoryReadAggregateTotalSelections,
  buildRepositoryReadAggregateProjectionSelections,
  buildRepositoryReadAggregateOuterSelections,
  groupSpecUsesSqlCompute,
  applyRepositoryReadAggregateCondition,
  resolveRepositoryReadAggregateKnownAliases,
  normalizeRepositoryAggregateDecimals,
} from './read_aggregate_helpers';
export type { NormalizedGroupSpec, NormalizedCompositeGroupSpec, NormalizedAgg } from './group_spec';
export {
  normalizeGroupBySpec,
  normalizeGroupBySpecs,
  normalizeFieldAggregation,
  rebuildGroupSpec,
  rebuildCompositeGroupSpec,
  rebuildAggFields,
} from './group_spec';
export { coerceToBucketStart, nextBucket, enumerateBuckets } from './time_bucket_runtime';
