// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createModelStore as defaultCreateModelStore } from '@/web/web/stores/registry';

/** Loose factory so unit tests can inject BrowseMany / FieldsGet stubs. */
export type ChatterModelStoreFactory = (model: string) => any;

let createModelStoreImpl: ChatterModelStoreFactory = defaultCreateModelStore as ChatterModelStoreFactory;

/** Creates a model store used by Chatter author / tracked-field hydration. */
export function createChatterModelStore(model: string): any {
  return createModelStoreImpl(model);
}

/** Test-only override for createChatterModelStore; pass null to restore the default. */
export function setChatterModelStoreFactoryForTest(factory: ChatterModelStoreFactory | null): void {
  createModelStoreImpl = factory || (defaultCreateModelStore as ChatterModelStoreFactory);
}
