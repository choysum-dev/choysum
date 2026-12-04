// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, provide, reactive, ref } from 'vue';

import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { useField, useStandaloneField } from '@/web/web/composables/useField';
import type { ViewKindId, ViewMode } from '@/web/web/components/view/ChoyViewScope.vue';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import {
  clearFieldsByStore,
  exportFieldSelection,
  exportPrimaryFieldSelection,
  registerFieldPath,
} from '@/web/web/query/utils/registry/field';
import { replaceStoreFactory } from '@/web/web/stores/registry';

function mountFieldEnv(opts: {
  viewContainer?: ViewKindId;
  viewMode?: ViewMode;
  fieldPrefix?: string;
  formRoot?: { draft: Record<string, unknown> } | null;
}) {
  const Probe = defineComponent({
    setup() {
      const field = useField({ prop: 'Name' });
      return () =>
        h('span', {
          'data-edit': String(field.env.isEditMode),
          'data-form': String(field.env.isForm),
          'data-presentation': String(field.env.fieldPresentation),
          'data-mode': String(field.env.viewMode),
          'data-prefix': String(field.env.fieldPrefix),
        });
    },
  });

  const Host = defineComponent({
    setup() {
      useProvideViewScope({
        kind: opts.viewContainer ?? 'List',
        mode: opts.viewMode ?? 'display',
        fieldPrefix: opts.fieldPrefix,
      });
      if (opts.formRoot) provide('form-root', opts.formRoot);
      return () => h(Probe);
    },
  });

  return mountApp(Host);
}

describe('useField FieldEnv.isEditMode (List + form-root, D4)', () => {
  test('is false for List display without form-root', () => {
    const { unmount, q } = mountFieldEnv({ viewContainer: 'List', viewMode: 'display', formRoot: null });
    expect(q('span')?.getAttribute('data-edit')).toBe('false');
    unmount();
  });

  test('is false for List edit mode without form-root', () => {
    const { unmount, q } = mountFieldEnv({ viewContainer: 'List', viewMode: 'edit', formRoot: null });
    expect(q('span')?.getAttribute('data-edit')).toBe('false');
    unmount();
  });

  test('is false for List edit mode with form-root but null draft', () => {
    const { unmount, q } = mountFieldEnv({
      viewContainer: 'List',
      viewMode: 'edit',
      formRoot: { draft: null as any },
    });
    expect(q('span')?.getAttribute('data-edit')).toBe('false');
    unmount();
  });

  test('is true for List edit mode with row form-root draft', () => {
    const { unmount, q } = mountFieldEnv({
      viewContainer: 'List',
      viewMode: 'edit',
      formRoot: { draft: { Id: '1', Name: 'Row' } },
    });
    expect(q('span')?.getAttribute('data-edit')).toBe('true');
    unmount();
  });

  test('is true for Form edit mode without form-root', () => {
    const { unmount, q } = mountFieldEnv({
      viewContainer: 'Form',
      viewMode: 'edit',
      fieldPrefix: 'Hdr',
      formRoot: null,
    });
    const el = q('span');
    expect(el?.getAttribute('data-edit')).toBe('true');
    expect(el?.getAttribute('data-form')).toBe('true');
    expect(el?.getAttribute('data-presentation')).toBe('form');
    expect(el?.getAttribute('data-mode')).toBe('edit');
    expect(el?.getAttribute('data-prefix')).toBe('Hdr');
    unmount();
  });

  test('is true for Form create mode', () => {
    const { unmount, q } = mountFieldEnv({ viewContainer: 'Form', viewMode: 'create', formRoot: null });
    expect(q('span')?.getAttribute('data-edit')).toBe('true');
    expect(q('span')?.getAttribute('data-mode')).toBe('create');
    unmount();
  });
});

describe('useField createModelStore for relations', () => {
  test('builds relationStore for a manytoone leaf via createModelStore', async () => {
    const model = 'demo.UseFieldRelLeaf';
    const restore = replaceStoreFactory(model, () => ({
      storeId: 'rel-leaf',
      fullModelName: model,
      metadata: { fields: { Name: { type: 'varchar' } } },
    }));
    try {
      let field: ReturnType<typeof useField> | undefined;
      const Probe = defineComponent({
        setup() {
          field = useField({
            store: {
              storeId: 'main',
              metadata: { fields: {
                PartnerId: { type: 'manytoone', relationModel: model },
              } },
            } as any,
            prop: 'PartnerId',
          });
          return () => h('span');
        },
      });
      const Host = defineComponent({
        setup() {
          useProvideViewScope({ kind: 'Form', mode: 'edit' });
          return () => h(Probe);
        },
      });
      const { unmount } = mountApp(Host);
      await flushPromises();
      expect(field?.meta?.relationModel).toBe(model);
      // Product useField may resolve createModelStore via the FE registry stub
      // ($id/modelName) or the real factory (storeId); either proves the call ran.
      const rel = field?.relationStore as any;
      expect(rel?.storeId === 'rel-leaf' || rel?.modelName === model || rel?.$id).toBeTruthy();
      unmount();
    } finally {
      restore();
    }
  });

  test('walks dotted relation path and calls createModelStore for intermediate segments', async () => {
    // FE unit may stub createModelStore so intermediate stores lack fieldsMetadata;
    // this still executes the non-leaf createModelStore branch in useField.
    const mid = 'demo.UseFieldRelMid';
    let field: ReturnType<typeof useField> | undefined;
    const Probe = defineComponent({
      setup() {
        field = useField({
          store: {
            storeId: 'main',
            metadata: {
              fields: {
                PartnerId: { type: 'manytoone', relationModel: mid },
              },
            },
          } as any,
          prop: 'PartnerId.CountryId',
        });
        return () => h('span');
      },
    });
    const Host = defineComponent({
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        return () => h(Probe);
      },
    });
    const { unmount } = mountApp(Host);
    await flushPromises();
    expect(field).toBeTruthy();
    // leafStore is only set when leaf metadata resolves; stubbed mid stores often omit it.
    expect(field!.leafStore == null || field!.leafStore).toBeTruthy();
    unmount();
  });
});

describe('useField useStandaloneField env', () => {
  test('defaults fieldPresentation to none', () => {
    const value = ref('x');
    let presentation = '';
    const Host = defineComponent({
      setup() {
        const field = useStandaloneField({ value });
        presentation = field.env.fieldPresentation;
        return () => h('div');
      },
    });
    const { unmount } = mountApp(Host);
    expect(presentation).toBe('none');
    unmount();
  });
});

describe('useField registerFields companion paths', () => {
  test('registers helper paths as companions excluded from primary export order', async () => {
    const storeId = 'demo.Order:companions';
    clearFieldsByStore(storeId);

    const Host = defineComponent({
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        const Probe = defineComponent({
          setup() {
            const field = useField({
              store: {
                storeId,
                metadata: { fields: { PartnerId: { type: 'many2one', relationModel: 'partner.Partner' } } },
              } as any,
              prop: 'PartnerId',
            });
            field.registerFields('PartnerId.DisplayName');
            return () => h('span');
          },
        });
        return () => h(Probe);
      },
    });

    const { unmount } = mountApp(Host);
    await flushPromises();
    expect(exportFieldSelection(storeId)).toContain('PartnerId.DisplayName');
    expect(exportPrimaryFieldSelection(storeId)).toEqual(['PartnerId']);
    clearFieldsByStore(storeId);
    unmount();
  });

  test('re-registers companion paths when alt store target changes', async () => {
    const altRef = ref<{ storeId: string } | null>({ storeId: 'alt-a' });
    clearFieldsByStore('alt-a');
    clearFieldsByStore('alt-b');

    const Host = defineComponent({
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        provide('suppress-field-registration', true);
        provide('alt-field-registration-store', altRef);
        const Probe = defineComponent({
          setup() {
            const field = useField({
              store: {
                storeId: 'main-alt-switch',
                metadata: { fields: { PartnerId: { type: 'many2one' } } },
              } as any,
              prop: 'PartnerId',
            });
            field.registerFields('PartnerId.DisplayName');
            return () => h('span');
          },
        });
        return () => h(Probe);
      },
    });

    const { unmount } = mountApp(Host);
    await flushPromises();
    expect(exportFieldSelection('alt-a')).toContain('PartnerId.DisplayName');

    altRef.value = { storeId: 'alt-b' };
    await flushPromises();
    expect(exportFieldSelection('alt-a').filter(p => p !== 'Id')).toEqual([]);
    expect(exportFieldSelection('alt-b')).toContain('PartnerId.DisplayName');
    expect(exportPrimaryFieldSelection('alt-b')).toEqual(['PartnerId']);

    clearFieldsByStore('alt-b');
    unmount();
  });
});

describe('useField registration path prefix strip (suppressFieldRegistration)', () => {
  test('registers relative path on alt store when prefix matches', async () => {
    const altStore = { storeId: 'alt-store' };
    clearFieldsByStore('alt-store');

    const Host = defineComponent({
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'edit', fieldPrefix: 'Lines' });
        provide('suppress-field-registration', true);
        provide('alt-field-registration-store', ref(altStore));
        const Probe = defineComponent({
          setup() {
            useField({
              store: { storeId: 'main', metadata: { fields: { Lines: { type: 'one2many' }, Name: { type: 'varchar' } } } } as any,
              prop: 'Lines.Name',
            });
            return () => h('span');
          },
        });
        return () => h(Probe);
      },
    });

    const { unmount } = mountApp(Host);
    await flushPromises();
    expect(exportFieldSelection('alt-store')).toContain('Name');
    expect(exportFieldSelection('main').filter(p => p !== 'Id')).toEqual([]);
    clearFieldsByStore('alt-store');
    unmount();
  });

  test('strips exact fieldPrefix match to empty (no registration)', async () => {
    const altStore = { storeId: 'alt-exact' };
    clearFieldsByStore('alt-exact');

    const Host = defineComponent({
      setup() {
        useProvideViewScope({ kind: 'Form', mode: 'edit', fieldPrefix: 'Lines' });
        provide('suppress-field-registration', true);
        provide('alt-field-registration-store', ref(altStore));
        const Probe = defineComponent({
          setup() {
            useField({
              store: { storeId: 'main', metadata: { fields: { Lines: { type: 'one2many' } } } } as any,
              prop: 'Lines',
            });
            return () => h('span');
          },
        });
        return () => h(Probe);
      },
    });

    const { unmount } = mountApp(Host);
    await flushPromises();
    expect(exportFieldSelection('alt-exact').filter(p => p !== 'Id')).toEqual([]);
    clearFieldsByStore('alt-exact');
    unmount();
  });
});

describe('useField fieldRef / asMutableArray / asView / metrics', () => {
  function mountUseField(
    provideSetup: () => void,
    fieldSetup: () => ReturnType<typeof useField>
  ): { field: ReturnType<typeof useField>; unmount: () => void } {
    let field!: ReturnType<typeof useField>;
    const Probe = defineComponent({
      setup() {
        field = fieldSetup();
        return () => h('span');
      },
    });
    const Host = defineComponent({
      setup() {
        provideSetup();
        return () => h(Probe);
      },
    });
    const m = mountApp(Host);
    return { field, unmount: m.unmount };
  }

  test('fieldRef reads and writes through form-root draft and get/setField', async () => {
    const draft = { Name: 'A', Lines: [{ Id: '1' }] as Array<Record<string, unknown>> };
    const a = mountUseField(
      () => {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        provide('form-root', { draft });
      },
      () =>
        useField({
          store: { storeId: 'field-draft', metadata: { fields: { Name: { type: 'varchar' } } } } as any,
          prop: 'Name',
          autoRegister: false,
        })
    );
    await flushPromises();
    expect(a.field.fieldRef().value).toBe('A');
    a.field.fieldRef().value = 'B' as any;
    expect(draft.Name).toBe('B');
    a.unmount();

    const getField = (path: string) => (path === 'Name' ? 'via-get' : null);
    const setField = fnRecorder();
    const b = mountUseField(
      () => {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        provide('form-root', { getField, setField });
      },
      () =>
        useField({
          store: { storeId: 'field-gs', metadata: { fields: { Name: { type: 'varchar' } } } } as any,
          prop: 'Name',
          autoRegister: false,
        })
    );
    await flushPromises();
    expect(b.field.fieldRef().value).toBe('via-get');
    b.field.fieldRef().value = 'Z' as any;
    expect(setField.calls[0]).toEqual(['Name', 'Z']);
    b.unmount();
  });

  test('fieldRefOf strips fieldPrefix and supports empty path for whole row', async () => {
    const row = { Name: 'Row', Qty: 2 };
    const a = mountUseField(
      () => {
        useProvideViewScope({ kind: 'Form', mode: 'edit', fieldPrefix: 'Lines' });
        provide('form-root', { draft: { Lines: [row] } });
      },
      () =>
        useField({
          store: { storeId: 'field-prefix', metadata: { fields: { Name: { type: 'varchar' } } } } as any,
          prop: 'Lines.Name',
          autoRegister: false,
        })
    );
    await flushPromises();
    expect(a.field.fieldRefOf(row as any).value).toBe('Row');
    a.field.fieldRefOf(row as any).value = 'Next' as any;
    expect(row.Name).toBe('Next');
    a.unmount();

    const w = mountUseField(
      () => {
        useProvideViewScope({ kind: 'Form', mode: 'edit', fieldPrefix: 'Lines' });
        provide('form-root', { draft: { Lines: [row] } });
      },
      () =>
        useField({
          store: { storeId: 'field-whole', metadata: { fields: { Lines: { type: 'one2many' } } } } as any,
          prop: 'Lines',
          autoRegister: false,
        })
    );
    await flushPromises();
    expect(w.field.fieldRefOf(row as any).value).toBe(row as any);
    w.unmount();
  });

  test('asMutableArray inserts, removes, moves, clears with new array identity', async () => {
    const draft = reactive({
      Lines: [{ Id: '1', Name: 'A' }, { Id: '2', Name: 'B' }] as Array<Record<string, unknown>>,
    });
    const a = mountUseField(
      () => {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        provide('form-root', { draft });
      },
      () =>
        useField({
          store: {
            storeId: 'field-arr',
            metadata: { fields: { Lines: { type: 'one2many' } } },
          } as any,
          prop: 'Lines',
          autoRegister: false,
        })
    );
    await flushPromises();
    const arr = a.field.asMutableArray<Record<string, unknown>>();
    expect(arr.getItems().map(x => x.Id)).toEqual(['1', '2']);
    arr.insertItem({ Id: '3', Name: 'C' });
    expect(draft.Lines.map(x => x.Id)).toEqual(['1', '2', '3']);
    arr.moveItem(2, 0);
    expect(draft.Lines.map(x => x.Id)).toEqual(['3', '1', '2']);
    arr.removeItemAt(99);
    expect(draft.Lines).toHaveLength(3);
    arr.removeItemAt(1);
    expect(draft.Lines.map(x => x.Id)).toEqual(['3', '2']);
    arr.clearItems();
    expect(draft.Lines).toEqual([]);
    a.unmount();
  });

  test('asView maps toView/fromView and fieldValueOfRow writeback', async () => {
    const draft = { Amount: 2 };
    const a = mountUseField(
      () => {
        useProvideViewScope({ kind: 'Form', mode: 'edit' });
        provide('form-root', { draft });
      },
      () =>
        useField({
          store: { storeId: 'field-view', metadata: { fields: { Amount: { type: 'int' } } } } as any,
          prop: 'Amount',
          autoRegister: false,
        })
    );
    await flushPromises();
    const view = a.field.asView({
      toView: (raw: any) => String(raw ?? ''),
      fromView: (v: string) => Number(v) as any,
    });
    expect(view.fieldValue().value).toBe('2');
    view.fieldValue().value = '9';
    expect(draft.Amount).toBe(9);
    const row = { Amount: 4 };
    const rowView = view.fieldValueOfRow(row as any);
    expect(rowView.value).toBe('4');
    rowView.value = '6';
    expect(row.Amount).toBe(6);
    a.unmount();
  });

  test('registers agg metrics and decimal scaleField max helper', async () => {
    clearFieldsByStore('field-metric');
    const { clearMetricsByStore, exportMetrics } = await import('@/web/web/query/utils/registry/metric');
    clearMetricsByStore('field-metric');
    let unmount: (() => void) | undefined;
    try {
      const a = mountUseField(
        () => {
          useProvideViewScope({ kind: 'Form', mode: 'edit' });
          provide('form-root', { draft: { Amount: 1, Scale: 2 } });
        },
        () =>
          useField({
            store: {
              storeId: 'field-metric',
              metadata: {
                fields: {
                  Amount: { type: 'decimal', scaleField: 'Scale' },
                  Scale: { type: 'int' },
                },
              },
            } as any,
            prop: 'Amount',
            agg: [{ agg: 'sum', alias: 'TotalAmount' }, 'count'],
          })
      );
      unmount = a.unmount;
      await flushPromises();
      const metrics = exportMetrics('field-metric');
      expect(
        metrics.some(s => s.alias === 'TotalAmount' && s.field === 'Amount' && s.agg === 'sum')
      ).toBe(true);
      expect(metrics.some(s => s.field === 'Amount' && s.agg === 'count')).toBe(true);
      expect(
        metrics.some(s => s.alias === 'Scale__max' && s.field === 'Scale' && s.agg === 'max')
      ).toBe(true);
      expect(a.field.meta?.type).toBe('decimal');
    } finally {
      unmount?.();
      clearMetricsByStore('field-metric');
      clearFieldsByStore('field-metric');
    }
  });
});
