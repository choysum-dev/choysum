// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

/** FE unit stub for `@/web/web/stores/registry` createModelStore. */
export function createModelStore(_model, opts) {
  // Tests set this to return a store with ensureFieldsGet / metadata.
  const hook = globalThis.__choysumFeCreateModelStore;
  if (typeof hook === 'function') {
    const custom = hook(_model, opts);
    if (custom != null) return custom;
  }
  opts = opts || {};
  return {
    $id: opts.storeId || 'fe-stub-store',
    modelName: _model,
    records: {},
    load: function () {
      return Promise.resolve();
    },
  };
}

export function listRegisteredModelNames() {
  return [];
}

export function registerStoreFactory(_modelName, _factory) {}

export function getStoreFactoryRegistryVersion() {
  return { value: 0 };
}

export default {
  createModelStore: createModelStore,
  listRegisteredModelNames: listRegisteredModelNames,
  registerStoreFactory: registerStoreFactory,
  getStoreFactoryRegistryVersion: getStoreFactoryRegistryVersion,
};
