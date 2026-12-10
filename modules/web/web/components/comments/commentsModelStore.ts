// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createModelStore as defaultCreateModelStore } from '@/web/web/stores/registry';

/** Loose factory so unit tests can inject BrowseMany / FieldsGet stubs. */
export type CommentsModelStoreFactory = (model: string) => any;

let createModelStoreImpl: CommentsModelStoreFactory = defaultCreateModelStore as CommentsModelStoreFactory;

/** Creates a model store used by Comments author / tracked-field hydration. */
export function createCommentsModelStore(model: string): any {
  return createModelStoreImpl(model);
}

/** Test-only override for createCommentsModelStore; pass null to restore the default. */
export function setCommentsModelStoreFactoryForTest(factory: CommentsModelStoreFactory | null): void {
  createModelStoreImpl = factory || (defaultCreateModelStore as CommentsModelStoreFactory);
}
