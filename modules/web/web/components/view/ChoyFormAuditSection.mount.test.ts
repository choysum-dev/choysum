// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * ChoyFormAuditSection: created/updated actors always; delete fields only when soft-delete is on.
 */

import { h } from 'vue';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
} from '@/web/web/__tests__/mountApp';
import ChoyCol from '@/web/web/components/layout/ChoyCol.vue';
import ChoyDatetimeField from '@/web/web/components/field/ChoyDatetimeField.vue';
import ChoyGrid from '@/web/web/components/layout/ChoyGrid.vue';
import ChoyManyToOneIdField from '@/web/web/components/field/ChoyManyToOneIdField.vue';
import ChoySection from '@/web/web/components/layout/ChoySection.vue';
import ChoyFormAuditSection from './ChoyFormAuditSection.vue';

const stubTargets = [ChoySection, ChoyGrid, ChoyCol, ChoyDatetimeField, ChoyManyToOneIdField] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'title', 'emptyDisplay'],
    setup(props: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop,
            'data-title': props.title,
            'data-readonly': props.readonly === true ? 'true' : undefined,
            'data-empty-display': props.emptyDisplay || undefined,
            ...attrs,
          },
          slots.default?.(),
        );
    },
  });
}

async function mountAudit(
  store: { metadata?: { softDelete?: boolean } },
  extraProps: Record<string, unknown> = {},
) {
  for (const Comp of stubTargets) stubPassthrough(Comp);
  const mounted = mountApp(ChoyFormAuditSection as any, {
    props: { store, ...extraProps },
  });
  await flushPromises();
  return mounted;
}

function restoreAll() {
  for (const Comp of stubTargets) restoreSfc(Comp);
}

test('ChoyFormAuditSection shows created/updated actors and delete fields by default', async () => {
  let mounted: ReturnType<typeof mountApp> | null = null;
  try {
    mounted = await mountAudit({ metadata: {} });
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoySection]')?.getAttribute('data-title')).toBe('Audit Information');
    const props = mounted.qa('[data-prop]').map((el) => el.getAttribute('data-prop'));
    expect(props).toEqual(['CreatedAt', 'CreatedUid', 'UpdatedAt', 'UpdatedUid', 'DeletedAt', 'DeletedUid']);
    expect(mounted.qa('[data-readonly=true]').length).toBe(6);
    for (const prop of ['CreatedUid', 'UpdatedUid', 'DeletedUid']) {
      expect(mounted.q(`[data-prop=${prop}]`)?.getAttribute('data-empty-display')).toBeNull();
    }
  } finally {
    mounted?.unmount();
    restoreAll();
  }
});

test('ChoyFormAuditSection omits delete fields when the model opts out of soft delete', async () => {
  let mounted: ReturnType<typeof mountApp> | null = null;
  try {
    mounted = await mountAudit({ metadata: { softDelete: false } });
    const props = mounted.qa('[data-prop]').map((el) => el.getAttribute('data-prop'));
    expect(props).toEqual(['CreatedAt', 'CreatedUid', 'UpdatedAt', 'UpdatedUid']);
    expect(props.includes('DeletedAt')).toBe(false);
    expect(props.includes('DeletedUid')).toBe(false);
    expect(mounted.q('[data-prop=CreatedUid]')?.getAttribute('data-empty-display')).toBeNull();
    expect(mounted.q('[data-prop=UpdatedUid]')?.getAttribute('data-empty-display')).toBeNull();
  } finally {
    mounted?.unmount();
    restoreAll();
  }
});

test('ChoyFormAuditSection omits the section title when hideTitle is set', async () => {
  let mounted: ReturnType<typeof mountApp> | null = null;
  try {
    mounted = await mountAudit({ metadata: {} }, { hideTitle: true });
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    const title = mounted.q('[data-stub=ChoySection]')?.getAttribute('data-title');
    expect(title === null || title === undefined || title === '').toBe(true);
  } finally {
    mounted?.unmount();
    restoreAll();
  }
});
