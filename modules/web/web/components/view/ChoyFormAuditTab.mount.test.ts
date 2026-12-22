// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * ChoyFormAuditTab: last notebook pane; label Audit Information; section title hidden.
 */

import { defineComponent, h } from 'vue';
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
import ChoyTabs from '@/web/web/components/layout/ChoyTabs.vue';
import ChoyFormAuditTab from './ChoyFormAuditTab.vue';

const stubTargets = [ChoySection, ChoyGrid, ChoyCol, ChoyDatetimeField, ChoyManyToOneIdField] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'title'],
    setup(props: any, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop,
            'data-title': props.title,
            'data-readonly': props.readonly === true ? 'true' : undefined,
            ...attrs,
          },
          slots.default?.(),
        );
    },
  });
}

test('ChoyFormAuditTab labels the pane and hides the section title', async () => {
  let mounted: ReturnType<typeof mountApp> | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            ChoyTabs as any,
            { defaultValue: 'audit', modelValue: 'audit' },
            {
              default: () => h(ChoyFormAuditTab as any, { store: { metadata: {} } }),
            },
          );
      },
    });
    mounted = mountApp(Host as any);
    await flushPromises();
    expect(mounted.text()).toContain('Audit Information');
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    const title = mounted.q('[data-stub=ChoySection]')?.getAttribute('data-title');
    expect(title === null || title === undefined || title === '').toBe(true);
    const props = mounted.qa('[data-prop]').map((el) => el.getAttribute('data-prop'));
    expect(props).toEqual(['CreatedAt', 'CreatedUid', 'UpdatedAt', 'UpdatedUid', 'DeletedAt', 'DeletedUid']);
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
  }
});
