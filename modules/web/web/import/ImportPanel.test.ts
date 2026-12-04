// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('ImportPanel smoke: mounts with minimal props', async () => {
  const { CreateWebClient } = await import('@/core/web/rpc/client_factory');
  const { ImportHub } = await import('@/core/web/import/pb/import_pb');
  const hub = CreateWebClient(ImportHub)() as any;
  const originalDescribe = hub.describeImportFields;
  hub.describeImportFields = async () => ({ fields: [], defaultFields: [] });

  const { default: Comp } = await import('./ImportPanel.vue');
  expect(Comp).toBeTruthy();

  const { router } = createFeStubRouter({
    route: {
      name: 'import-panel-smoke',
      path: '/web/import',
      fullPath: '/web/import',
      params: {},
      query: {},
      meta: {},
    },
  });

  const mounted = mountApp(Comp as any, {
    props: {
      model: 'partner.Partner',
      companyId: 'c1',
      modelValue: true,
    },
    reactiveProps: true,
    plugins: [createPinia(), router],
  });
  await flushPromises();

  const s = mounted.setupState() as {
    visible?: { value: boolean } | boolean;
    preparePanelOpen?: () => void;
  };
  // Ensure dialog open prepares the upload FormView (hosts review chrome).
  if (s.visible && typeof s.visible === 'object' && 'value' in s.visible) {
    s.visible.value = true;
  }
  s.preparePanelOpen?.();
  await flushPromises();

  const content =
    mounted.el.querySelector('[data-slot="dialog-content"]') ||
    document.body.querySelector('[data-slot="dialog-content"]');
  expect(content).not.toBeNull();
  expect(content!.querySelector('[data-slot="dialog-footer"]')).not.toBeNull();
  expect(
    (content!.textContent || '').includes('Import data') ||
      (content!.textContent || '').includes('导入数据'),
  ).toBe(true);
  expect(content!.querySelector('[data-anchor="choy.stepper"]')).toBeNull();
  expect(content!.querySelector('.import-panel-steps')).toBeNull();
  expect(content!.querySelector('[data-testid="import-panel-import-action"]')).not.toBeNull();
  expect(content!.querySelector('[data-testid="import-panel-review-action"]')).toBeNull();
  expect(content!.querySelector('[data-testid="import-panel-back"]')).toBeNull();
  // Upload + review chrome live inside one FormView; empty body is the drop target.
  expect(content!.querySelector('.import-panel-form')).not.toBeNull();
  expect(content!.querySelector('[data-testid="choy-import-review-grid"]')).not.toBeNull();
  expect(content!.querySelector('[data-testid="choy-import-review-grid-empty-table"]')).not.toBeNull();
  const emptyBody = content!.querySelector('[data-testid="choy-import-review-grid-empty-body"]');
  expect(emptyBody).not.toBeNull();
  expect(emptyBody!.querySelector('[data-testid="import-panel-upload-file"]')).not.toBeNull();
  expect(content!.querySelector('.import-panel-upload-bar')).toBeNull();
  const panelText = content!.textContent || '';
  expect(panelText.includes('No columns') || panelText.includes('无列')).toBe(false);
  expect(
    panelText.includes('Drop a CSV file here, or click to choose') ||
      panelText.includes('拖放 CSV 文件到此处，或点击选择'),
  ).toBe(true);
  expect(
    panelText.includes('Column mapping') || panelText.includes('列映射'),
  ).toBe(true);
  expect(content!.querySelector('[data-testid="import-panel-mapping-placeholder"]')).toBeNull();
  expect(content!.querySelector('[data-testid="import-panel-no-mapped-columns"]')).toBeNull();
  expect(content!.querySelector('[data-testid="import-panel-preview-messages"]')).toBeNull();
  expect(content!.querySelector('[data-testid="import-panel-import-action"]')).not.toBeNull();
  mounted.unmount();
  hub.describeImportFields = originalDescribe;
});
