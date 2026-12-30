// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { MetadataStorage } from '@/core/service/api/metadata';
import MetaUiResource from '../models/ui_resource';
import MetaUiResourceMenuRoute from '../models/ui_resource_menu_route';
import MetaUiResourceRouteAction from '../models/ui_resource_route_action';

const UI_RESOURCE_MODELS = [MetaUiResource, MetaUiResourceMenuRoute, MetaUiResourceRouteAction];

/**
 * Temporarily clears UI resource catalog `readonly` so tests can seed rows.
 * Production writes stay on the Go loader path.
 */
export async function withCatalogFixtureWrite<T>(fn: () => Promise<T>): Promise<T> {
  const restored: Array<{ meta: { readonly?: boolean }; prev: boolean | undefined }> = [];
  for (const Model of UI_RESOURCE_MODELS) {
    const meta = MetadataStorage.instance.getModelMetadata(Model as any) as { readonly?: boolean } | undefined;
    if (!meta) {
      throw new Error('missing model metadata for catalog fixture write');
    }
    restored.push({ meta, prev: meta.readonly });
    meta.readonly = false;
  }
  try {
    return await fn();
  } finally {
    for (const item of restored) {
      item.meta.readonly = item.prev;
    }
  }
}
