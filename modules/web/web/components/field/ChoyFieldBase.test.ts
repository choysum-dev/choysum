// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Mount wiring for ChoyFieldBase label/help/translate/company-values and list-editing-row-id gate.
 * Dialog child SFCs are stubbed; their own suites remain smoke until store-heavy mounts are green.
 */

import { computed, defineComponent, h, nextTick, ref } from 'vue';

import { createTermReference } from '@/core/service/i18n';
import type { UseField } from '@/web/web/composables/useField';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyBadge from '@/web/web/components/layout/ChoyBadge.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ChoyFieldBase from './ChoyFieldBase.vue';
import { focusMovedIntoOwnedPortal } from './fieldOwnedPortalFocus';
import FieldCompanyValuesDialog from './ChoyFieldCompanyValuesDialog.vue';
import FieldTranslationsDialog from './ChoyFieldTranslationsDialog.vue';
function makeBinding(
  meta?: {
    string?: string;
    stringText?: ReturnType<typeof createTermReference>;
    help?: string;
    helpText?: ReturnType<typeof createTermReference>;
    translate?: boolean;
    companyDependent?: boolean;
    isReadonly?: boolean;
    notNull?: boolean;
    type?: string;
  },
  opts?: {
    recordId?: string | null;
    isEditMode?: boolean;
    fieldPrefix?: string | null;
    store?: any;
    fieldPresentation?: 'form' | 'cell' | 'none';
  }
): UseField & { __value: any } {
  const value = ref('x');
  const recordId = opts && 'recordId' in opts ? opts.recordId : '1';
  const record = ref(recordId ? { Id: recordId } : {});
  const presentation = opts?.fieldPresentation ?? 'form';
  return {
    env: {
      isForm: presentation === 'form',
      fieldPresentation: presentation,
      isEditMode: opts?.isEditMode ?? true,
      viewMode: opts?.isEditMode === false ? 'display' : 'edit',
      fieldPrefix: opts?.fieldPrefix ?? null,
    },
    prop: 'AccessTokenId',
    meta: meta as any,
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => record.value) as any,
    registerFields: () => {},
    store: ('store' in (opts || {}) ? opts?.store : {}) as any,
    asView: () => ({ fieldValue: () => value }) as any,
    __value: value,
  } as any;
}

const EditStub = defineComponent({
  name: 'EditStub',
  setup() {
    return () => h('div', { class: 'edit-stub' }, 'edit');
  },
});

const DisplayStub = defineComponent({
  name: 'DisplayStub',
  setup() {
    return () => h('div', { class: 'display-stub' }, 'display');
  },
});

const dialogSfcs = [FieldTranslationsDialog, FieldCompanyValuesDialog];

function restoreAll() {
  restoreSfc(ChoyButton as any);
  restoreSfc(ChoyBadge as any);
  for (const Comp of dialogSfcs) restoreSfc(Comp as any);
  restoreSfc(ChoyTableColumn as any);
}

function installUiStubs() {
  stubSfc(ChoyButton as any, {
    name: 'ChoyButton',
    inheritAttrs: false,
    props: {
      type: { type: String, default: 'button' },
      variant: { type: String, default: 'default' },
      size: { type: String, default: 'default' },
      disabled: { type: Boolean, default: false },
      class: { type: [String, Object, Array], default: undefined },
      as: { type: String, default: 'button' },
    },
    emits: ['click'],
    setup(p: any, { slots, emit, attrs }: any) {
      return () =>
        h(
          'button',
          {
            type: p.type || 'button',
            class: p.class || attrs.class,
            'aria-label': attrs['aria-label'],
            disabled: p.disabled || undefined,
            onClick: (e: Event) => emit('click', e),
          },
          slots.default?.()
        );
    },
  });
  stubSfc(ChoyBadge as any, {
    name: 'ChoyBadge',
    inheritAttrs: false,
    props: {
      variant: { type: String, default: 'default' },
      class: { type: [String, Object, Array], default: undefined },
    },
    setup(p: any, { slots, attrs }: any) {
      return () =>
        h(
          'span',
          {
            'data-slot': 'badge',
            'data-testid': attrs['data-testid'] || 'choy-field-badge',
            class: p.class || attrs.class,
          },
          slots.default?.(),
        );
    },
  });
}

function installDialogStubs(opts?: {
  onTranslateSaved?: (v: string | null) => void;
  onCompanySaved?: (v: unknown) => void;
}) {
  stubSfc(FieldTranslationsDialog as any, {
    name: 'FieldTranslationsDialog',
    props: ['modelValue', 'store', 'recordId', 'fieldName', 'fieldLabel', 'draftValue', 'maxLength'],
    emits: ['update:modelValue', 'saved'],
    setup(p: any, { emit }: any) {
      return () =>
        h('div', {
          class: 'translations-dialog',
          'data-open': String(!!p.modelValue),
          'data-field': String(p.fieldName || ''),
          onClick: () => {
            opts?.onTranslateSaved?.(null);
            emit('saved', 'translated-value');
            emit('update:modelValue', false);
          },
        });
    },
  });
  stubSfc(FieldCompanyValuesDialog as any, {
    name: 'FieldCompanyValuesDialog',
    props: ['modelValue', 'store', 'recordId', 'fieldName', 'fieldLabel', 'fieldType', 'draftValue', 'maxLength'],
    emits: ['update:modelValue', 'saved'],
    setup(p: any, { emit }: any) {
      return () =>
        h('div', {
          class: 'company-values-dialog',
          'data-open': String(!!p.modelValue),
          'data-type': String(p.fieldType || ''),
          onClick: () => {
            opts?.onCompanySaved?.(null);
            emit('saved', 'company-value');
            emit('update:modelValue', false);
          },
        });
    },
  });
}

function mountBase(
  props: Record<string, unknown>,
  opts?: {
    provide?: Record<string, unknown>;
    slots?: Record<string, (...args: any[]) => any>;
    dialog?: {
      onTranslateSaved?: (v: string | null) => void;
      onCompanySaved?: (v: unknown) => void;
    };
  }
) {
  installUiStubs();
  installDialogStubs(opts?.dialog);
  return mountApp(ChoyFieldBase as any, {
    props,
    provide: opts?.provide,
    slots: opts?.slots || {
      edit: () => h(EditStub),
      display: () => h(DisplayStub),
    },
  });
}

describe('ChoyFieldBase label and help', () => {
  afterEach(() => {
    restoreAll();
  });

  test('component options name is ChoyFieldBase (not legacy FieldBase)', () => {
    expect((ChoyFieldBase as any).name || (ChoyFieldBase as any).__name).toBe('ChoyFieldBase');
  });

  test('renders badge prop after the form value', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name' }, { isEditMode: false }),
      renderMode: 'form',
      badge: 'Built-in',
    });
    const badge = m.q('[data-testid=choy-field-badge]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent || '').toContain('Built-in');
    m.unmount();
  });

  test('badge slot overrides badge prop text', () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Name' }, { isEditMode: false }),
        renderMode: 'form',
        badge: 'Built-in',
      },
      {
        slots: {
          edit: () => h(EditStub),
          display: () => h(DisplayStub),
          badge: () => 'Custom chip',
        },
      },
    );
    expect(m.q('[data-testid=choy-field-badge]')?.textContent || '').toContain('Custom chip');
    m.unmount();
  });

  test('omits badge chrome when badge prop is empty', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name' }, { isEditMode: false }),
      renderMode: 'form',
      badge: '   ',
    });
    expect(m.q('[data-testid=choy-field-badge]')).toBeNull();
    m.unmount();
  });

  test('fitWidth shrinks form chrome instead of w-full', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name' }, { isEditMode: true }),
      renderMode: 'form',
      fitWidth: true,
    });
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root).not.toBeNull();
    expect(root?.hasAttribute('data-fit-width')).toBe(true);
    expect(root?.className || '').toContain('w-auto');
    expect(root?.className || '').not.toMatch(/(^|\s)w-full(\s|$)/);
    m.unmount();
  });

  test('omits props.label and shows meta string fallback', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Access Token ID' }),
      renderMode: 'form',
    });
    const label = m.q('[data-slot="field-label"]');
    expect(label?.textContent).toContain('Access Token ID');
    expect(label?.getAttribute('for')).toBe('fld-AccessTokenId');
    m.unmount();
  });

  test('scopes default ids to a nested ManyToOne store', () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Country' }, { store: { storeId: 'm2o-nested-base.Address-0' } }),
        renderMode: 'form',
      },
      {
        slots: {
          edit: (args: { inputId?: string }) => h('input', { id: args.inputId, class: 'id-probe' }),
          display: () => h('span'),
        },
      },
    );
    expect(m.q('[data-slot="field-label"]')?.getAttribute('for')).toBe(
      'fld-m2o-nested-base_Address-0-AccessTokenId',
    );
    expect((m.q('input.id-probe') as HTMLInputElement | null)?.id).toBe(
      'fld-m2o-nested-base_Address-0-AccessTokenId',
    );
    m.unmount();
  });

  test('uses explicit id for label for and edit-slot inputId', () => {
    const m = mountBase(
      { binding: makeBinding(), renderMode: 'form', id: 'register-confirm' },
      {
        slots: {
          edit: (args: { inputId?: string }) => h('input', { id: args.inputId, class: 'id-probe' }),
          display: () => h('span'),
        },
      },
    );
    expect(m.q('[data-slot="field-label"]')?.getAttribute('for')).toBe('register-confirm');
    expect((m.q('input.id-probe') as HTMLInputElement | null)?.id).toBe('register-confirm');
    m.unmount();
  });

  test('omits label for when labelForControl is false and exposes labelId', () => {
    const m = mountBase(
      { binding: makeBinding({ string: 'Body' }), renderMode: 'form', labelForControl: false },
      {
        slots: {
          edit: (args: { inputId?: string; labelId?: string }) =>
            h('div', {
              id: args.inputId,
              'aria-labelledby': args.labelId,
              class: 'composite-probe',
              tabindex: '-1',
            }),
          display: () => h('span'),
        },
      },
    );
    const label = m.q('[data-slot="field-label"]');
    // Non-labelable controls must not use <label> (Chrome orphan-label issue).
    expect(label?.tagName).toBe('DIV');
    expect(label?.getAttribute('for')).toBeFalsy();
    expect(label?.id).toBe('fld-AccessTokenId-label');
    expect(m.q('.composite-probe')?.getAttribute('aria-labelledby')).toBe('fld-AccessTokenId-label');
    m.unmount();
  });

  test('omits label for in readonly form display', () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Line count' }, { isEditMode: false }),
        renderMode: 'form',
      },
      {
        slots: {
          edit: () => h('input', { class: 'edit-probe' }),
          display: () => h('span', { class: 'display-probe' }, '3'),
        },
      },
    );
    const label = m.q('[data-slot="field-label"]');
    expect(label?.tagName).toBe('DIV');
    expect(label?.getAttribute('for')).toBeFalsy();
    m.unmount();
  });

  test('shows required asterisk on form label only while editable', () => {
    const display = mountBase(
      {
        binding: makeBinding({ string: 'NameChar', notNull: true }, { isEditMode: false }),
        renderMode: 'form',
      },
      {
        slots: {
          edit: () => h('input'),
          display: () => h('span', { class: 'display-probe' }, 'Virt Lines'),
        },
      },
    );
    expect(display.q('[data-slot="field-label"]')?.textContent).not.toContain('*');
    expect(display.q('[data-slot="field-required"]')).toBeTruthy();
    display.unmount();

    const edit = mountBase(
      {
        binding: makeBinding({ string: 'NameChar', notNull: true }, { isEditMode: true }),
        renderMode: 'form',
      },
      {
        slots: {
          edit: () => h('input', { class: 'edit-probe' }),
          display: () => h('span'),
        },
      },
    );
    expect(edit.q('[data-slot="field-label"]')?.textContent).toContain('*');
    expect(edit.q('[data-slot="field-required"]')).toBeTruthy();
    edit.unmount();

    const optionalDisplay = mountBase(
      {
        binding: makeBinding({ string: 'Nickname', notNull: false }, { isEditMode: false }),
        renderMode: 'form',
      },
      {
        slots: {
          edit: () => h('input'),
          display: () => h('span', { class: 'optional-display' }, 'nick'),
        },
      },
    );
    expect(optionalDisplay.q('[data-slot="field-label"]')?.textContent).not.toContain('*');
    optionalDisplay.unmount();

    const optionalEdit = mountBase(
      {
        binding: makeBinding({ string: 'Nickname', notNull: false }, { isEditMode: true }),
        renderMode: 'form',
      },
      {
        slots: {
          edit: () => h('input', { class: 'optional-edit' }),
          display: () => h('span'),
        },
      },
    );
    expect(optionalEdit.q('[data-slot="field-label"]')?.textContent).not.toContain('*');
    optionalEdit.unmount();
  });

  test('lets explicit label override metadata', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Access Token ID' }),
      label: 'Custom Name',
      renderMode: 'form',
    });
    expect(m.q('[data-slot="field-label"]')?.textContent).toContain('Custom Name');
    m.unmount();
  });

  test('prefers FieldsGet overlay translated string via store helpers', () => {
    const binding = makeBinding({ string: 'Access Token ID' });
    binding.store = {
      getFieldMeta: (name: string) =>
        name === 'AccessTokenId'
          ? ({ type: 'varchar', typeAnnotation: 'string', id: '1', string: '访问令牌 ID' } as any)
          : undefined,
      getFieldsGetTranslatedString: (name: string) => (name === 'AccessTokenId' ? '访问令牌 ID' : undefined),
    } as any;
    const m = mountBase({ binding, renderMode: 'form' });
    expect(m.q('[data-slot="field-label"]')?.textContent).toContain('访问令牌 ID');
    m.unmount();
  });

  test('renders form label help tip when meta.help is present', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Code', help: 'Short unique code used in references' }),
      renderMode: 'form',
    });
    const help = m.q('[data-slot="form-help"]') as HTMLElement | null;
    expect(help).toBeTruthy();
    // TooltipContent carries the tip; avoid native title (would double with the portal tip).
    expect(help!.getAttribute('title')).toBeFalsy();
    expect(help!.getAttribute('aria-label') || '').toContain('Short unique code used in references');
    m.unmount();
  });

  test('prefers explicit help prop over meta.help', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Code', help: 'From meta' }),
      help: 'From prop',
      renderMode: 'form',
    });
    const help = m.q('[data-slot="form-help"]') as HTMLElement | null;
    expect(help).toBeTruthy();
    expect(help!.getAttribute('aria-label') || '').toContain('From prop');
    expect(help!.getAttribute('aria-label') || '').not.toContain('From meta');
    m.unmount();
  });

  test('omits help tip when help is blank', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Code', help: '   ' }),
      renderMode: 'form',
    });
    expect(m.q('[data-slot="form-help"]')).toBeFalsy();
    m.unmount();
  });

  test('renders inline help tip beside the control with the same tip chrome as form', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Code', help: 'Inline help text' }),
      renderMode: 'inline',
    });
    expect(m.q('.choy-field-base__inline-wrap')).toBeTruthy();
    const help = m.q('[data-slot="form-help"]') as HTMLElement | null;
    expect(help).toBeTruthy();
    expect(help!.className || '').toContain('choy-field-base__help-btn');
    expect(help!.getAttribute('title')).toBeFalsy();
    expect(help!.getAttribute('aria-label') || '').toContain('Inline help text');
    m.unmount();
  });
});

describe('ChoyFieldBase FieldsGet readonly', () => {
  afterEach(() => {
    restoreAll();
  });

  test('honors FieldsGet isReadonly overlay and shows display slot', async () => {
    const binding = makeBinding({ string: 'Token' });
    binding.store = {
      getFieldMeta: () => ({ type: 'varchar', isReadonly: true } as any),
      ensureFieldsGet: async () => ({}),
    } as any;
    const m = mountBase({ binding, renderMode: 'form' });
    await flushPromises();
    expect(m.q('.display-stub')).toBeTruthy();
    expect(m.q('.edit-stub')).toBeFalsy();
    m.unmount();
  });

  test('honors static binding.meta.isReadonly without FieldsGet overlay', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Token', isReadonly: true }),
      renderMode: 'form',
    });
    expect(m.q('.display-stub')).toBeTruthy();
    expect(m.q('.edit-stub')).toBeFalsy();
    m.unmount();
  });
});

describe('ChoyFieldBase translate and company values actions', () => {
  afterEach(() => {
    restoreAll();
  });

  test('shows translate icon and applies saved value to the field binding', async () => {
    const binding = makeBinding({ string: 'Name', translate: true, type: 'char' });
    const m = mountBase({ binding, renderMode: 'form' });
    expect(m.q('.choy-field-base__translate-btn')).toBeTruthy();
    expect(m.q('.translations-dialog')?.getAttribute('data-open')).toBe('false');

    m.click('.choy-field-base__translate-btn');
    await nextTick();
    expect(m.q('.translations-dialog')?.getAttribute('data-open')).toBe('true');

    m.click('.translations-dialog');
    await flushPromises();
    expect(binding.__value.value).toBe('translated-value');
    m.unmount();
  });

  test('hides translate icon when binding.store is missing', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name', translate: true }, { store: undefined }),
      renderMode: 'form',
    });
    expect(m.q('.choy-field-base__translate-btn')).toBeFalsy();
    m.unmount();
  });

  test('hides translate icon when record has no Id', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name', translate: true }, { recordId: null }),
      renderMode: 'form',
    });
    expect(m.q('.choy-field-base__translate-btn')).toBeFalsy();
    m.unmount();
  });

  test('shows company-values icon and applies saved value', async () => {
    const binding = makeBinding({ string: 'Name', companyDependent: true, type: 'char' });
    const m = mountBase({ binding, renderMode: 'form' });
    expect(m.q('.choy-field-base__company-values-btn')).toBeTruthy();

    m.click('.choy-field-base__company-values-btn');
    await nextTick();
    expect(m.q('.company-values-dialog')?.getAttribute('data-open')).toBe('true');

    m.click('.company-values-dialog');
    await flushPromises();
    expect(binding.__value.value).toBe('company-value');
    m.unmount();
  });

  test('hides company-values icon when meta.companyDependent is missing', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name' }),
      renderMode: 'form',
    });
    expect(m.q('.choy-field-base__company-values-btn')).toBeFalsy();
    m.unmount();
  });
});

describe('ChoyFieldBase list-editing-row-id gate', () => {
  afterEach(() => {
    restoreAll();
  });

  function installOvColumnStub(row: Record<string, unknown>) {
    stubSfc(ChoyTableColumn as any, {
      name: 'ChoyTableColumn',
      props: ['prop', 'label', 'vColumnProps'],
      setup(_p: any, { slots }: any) {
        return () => h('div', { class: 'ov-column-stub' }, slots.default?.({ row, $index: 0 }));
      },
    });
  }

  function mountTableCell(row: Record<string, unknown>, editingId: string | null, fieldPrefix?: string | null) {
    const editing = ref(editingId);
    installUiStubs();
    installDialogStubs();
    installOvColumnStub(row);
    return mountApp(ChoyFieldBase as any, {
      props: {
        binding: makeBinding({ string: 'Name' }, { fieldPrefix: fieldPrefix ?? null }),
        renderMode: 'table',
      },
      provide: { 'list-editing-row-id': editing },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
  }

  test('shows edit slot only for the row matching list-editing-row-id', () => {
    const m = mountTableCell({ Id: 'row-1' }, 'row-1');
    expect(m.q('.edit-stub')).toBeTruthy();
    expect(m.q('.display-stub')).toBeFalsy();
    m.unmount();
  });

  test('table cell wrapper id stays distinct from the edit control id', () => {
    const editing = ref('row-1');
    installUiStubs();
    installDialogStubs();
    installOvColumnStub({ Id: 'row-1' });
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding: makeBinding({ string: 'Name' }),
        renderMode: 'table',
      },
      provide: { 'list-editing-row-id': editing },
      slots: {
        edit: (args: { inputId?: string }) => h('input', { id: args.inputId, class: 'id-probe' }),
        display: () => h(DisplayStub),
      },
    });
    const cell = m.q('.choy-field-base__cell');
    const input = m.q('input.id-probe') as HTMLInputElement | null;
    expect(input?.id).toBe('fld-AccessTokenId-row-1');
    expect(cell?.id).toBeFalsy();
    m.unmount();
  });

  test('shows display when row id differs under active list-editing-row-id', () => {
    const m = mountTableCell({ Id: 'row-2' }, 'row-1');
    expect(m.q('.display-stub')).toBeTruthy();
    expect(m.q('.edit-stub')).toBeFalsy();
    m.unmount();
  });

  test('allows all rows in edit mode when list-editing-row-id is not injected', () => {
    installUiStubs();
    installDialogStubs();
    installOvColumnStub({ Id: 'row-9' });
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding: makeBinding({ string: 'Name' }),
        renderMode: 'table',
      },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    expect(m.q('.edit-stub')).toBeTruthy();
    m.unmount();
  });

  test('skips list-editing-row-id gate for nested relation tables with fieldPrefix', () => {
    const m = mountTableCell({ Id: 'child-1' }, 'other-row', 'Lines');
    expect(m.q('.edit-stub')).toBeTruthy();
    m.unmount();
  });

  test('table overlay paints visible cell error under the control', async () => {
    const { FIELD_ERROR_SPACE_KEY } = await import('@/web/web/composables/fieldErrorSpace');
    const errMap = ref(new Map<string, string>([['Lines(id=row-1).Name', 'bad cell']]));
    installUiStubs();
    installDialogStubs();
    installOvColumnStub({ Id: 'row-1' });
    const binding = makeBinding({ string: 'Name' }, { fieldPrefix: 'Lines' });
    (binding as any).prop = 'Lines.Name';
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding,
        renderMode: 'table',
        inlineErrorSpace: 'overlay',
      },
      provide: {
        'field-errors': errMap,
        [FIELD_ERROR_SPACE_KEY as any]: 'overlay',
      },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    const item = m.q('.choy-field-base__cell-item') as HTMLElement | null;
    expect(String(item?.className || '')).toContain('relative');
    expect(item?.getAttribute('title')).toBe('bad cell');
    expect(item?.getAttribute('data-error')).toBe('bad cell');
    const err = m.q('[data-slot="field-error"]') as HTMLElement | null;
    expect(err?.textContent).toContain('bad cell');
    expect(String(err?.className || '')).toContain('choy-field-base__error--overlay');
    expect(String(err?.className || '')).toContain('absolute');
    expect(m.q('.sr-only')).toBeFalsy();
    m.unmount();
  });

  test('evaluates client rules and registers with form validators', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Name' });
    binding.__value.value = '';
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding,
        renderMode: 'form',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (!v) cb(new Error('need value'));
              else cb();
            },
          },
        ],
      },
      provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    // Mount evaluates rules for submit gating but must not paint errors yet.
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    expect(validators.size).toBe(1);
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('need value');
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')?.textContent).toContain('need value');
    binding.__value.value = 'ok';
    await flushPromises();
    expect(await validate()).toBe('');
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    m.unmount();
    expect(validators.size).toBe(0);
  });

  test('auto-requires from meta.notNull without explicit rules', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Sequence', notNull: true });
    binding.__value.value = '';
    const m = mountApp(ChoyFieldBase as any, {
      props: { binding, renderMode: 'form' },
      provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('Required');
    await flushPromises();
    // Auto-required: toast/chrome only — no visible inline copy; sr-only keeps a11y association.
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    expect(m.q('[data-slot="field-error-sr"]')?.textContent).toContain('Required');
    expect(m.q('[data-invalid="true"]')).toBeTruthy();
    expect(m.q('[data-slot="field-label"]')?.className || '').toContain('text-destructive');
    binding.__value.value = '1';
    await flushPromises();
    expect(await validate()).toBe('');
    await flushPromises();
    expect(m.q('[data-invalid="true"]')).toBeFalsy();
    m.unmount();
  });

  test('nested relation columns validate each row; empty collection passes', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const lines = ref<Array<{ Name?: string }>>([]);
    const binding = makeBinding({ string: 'Name', notNull: true }, { fieldPrefix: 'Lines' });
    (binding as any).prop = 'Lines.Name';
    (binding as any).recordRef = () => computed(() => ({ Lines: lines.value }));
    (binding as any).fieldRefOf = (row: { Name?: string }) =>
      computed({
        get: () => row?.Name,
        set: (v: string) => {
          if (row) row.Name = v;
        },
      });
    const m = mountApp(ChoyFieldBase as any, {
      props: { binding, renderMode: 'form' },
      provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('');
    lines.value = [{ Name: '' }, { Name: 'ok' }];
    await flushPromises();
    expect(await validate()).toBe('Required');
    lines.value = [{ Name: 'a' }, { Name: 'b' }];
    await flushPromises();
    expect(await validate()).toBe('');
    m.unmount();
  });

  test('dotted paths use binding.meta.notNull, not a same-named root FieldsGet overlay', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    // Root "Code" overlay says optional; leaf Partner.Code meta says required.
    const binding = makeBinding(
      { string: 'Code', notNull: true },
      {
        store: {
          getFieldMeta: (name: string) => (name === 'Code' ? { notNull: false, string: 'Code' } : undefined),
        },
      },
    );
    (binding as any).prop = 'Partner.Code';
    binding.__value.value = '';
    const m = mountApp(ChoyFieldBase as any, {
      props: { binding, renderMode: 'form' },
      provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('Required');
    expect(m.q('[data-slot="field-required"]')).toBeTruthy();
    m.unmount();
  });

  test('keeps explicit required message when rules already include required', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Title', notNull: true });
    binding.__value.value = '';
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding,
        renderMode: 'form',
        rules: [{ required: true, message: 'custom required' }],
      },
      provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('custom required');
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')?.textContent).toContain('custom required');
    expect(m.q('[data-slot="field-error"]')?.textContent).not.toContain('Required');
    m.unmount();
  });

  test('runs notNull required before additive custom validators', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Code', notNull: true });
    binding.__value.value = '';
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding,
        renderMode: 'form',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (v === 'bad') cb(new Error('pattern'));
              else cb();
            },
          },
        ],
      },
      provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('Required');
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    expect(m.q('[data-slot="field-error-sr"]')?.textContent).toContain('Required');
    expect(m.q('[data-invalid="true"]')).toBeTruthy();
    binding.__value.value = 'bad';
    await flushPromises();
    expect(await validate()).toBe('pattern');
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')?.textContent).toContain('pattern');
    expect(m.q('[data-slot="field-error-sr"]')).toBeFalsy();
    m.unmount();
  });

  test('reveals client rules on focusout outside the field, not within it', async () => {
    installUiStubs();
    installDialogStubs();
    const FocusableEdit = defineComponent({
      name: 'FocusableEdit',
      setup() {
        return () =>
          h('div', {}, [
            h('button', { class: 'edit-empty-ac', type: 'button', 'aria-controls': '' }, 'skip'),
            h('button', { class: 'edit-stub', type: 'button', 'aria-controls': 'portal-list' }, 'edit'),
          ]);
      },
    });
    const binding = makeBinding({ string: 'Name' });
    binding.__value.value = '';
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding,
        renderMode: 'form',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (!v) cb(new Error('need value'));
              else cb();
            },
          },
        ],
      },
      slots: {
        edit: () => h(FocusableEdit),
        display: () => h(DisplayStub),
      },
    });
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement;
    const inner = m.q('.edit-stub') as HTMLElement;
    expect(root && inner).toBeTruthy();
    // QuickJS FE harness has no FocusEvent; synthesize focusout with relatedTarget.
    const dispatchFocusOut = (relatedTarget: EventTarget | null) => {
      const ev = new Event('focusout', { bubbles: true });
      Object.defineProperty(ev, 'relatedTarget', { value: relatedTarget, configurable: true });
      inner.dispatchEvent(ev);
    };
    // Focus moved to a control still inside the field root — do not reveal.
    dispatchFocusOut(inner);
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    // Focus moved into a portaled popup owned by this field — still not a blur.
    const portal = document.createElement('div');
    portal.id = 'portal-list';
    const portalItem = document.createElement('button');
    portalItem.type = 'button';
    portal.appendChild(portalItem);
    document.body.appendChild(portal);
    expect(focusMovedIntoOwnedPortal(root, portalItem)).toBe(true);
    dispatchFocusOut(portalItem);
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    portal.remove();
    // Focus left the field — reveal client-rule errors.
    dispatchFocusOut(null);
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')?.textContent).toContain('need value');
    m.unmount();
  });

  test('client validators stay isolated across same-prop instances', async () => {
    installUiStubs();
    installDialogStubs();
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const bindingA = makeBinding({ string: 'Name' });
    bindingA.prop = 'Name';
    bindingA.__value.value = '';
    const bindingB = makeBinding({ string: 'Name' });
    bindingB.prop = 'Name';
    bindingB.__value.value = 'keep';
    const rules = [
      {
        validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
          if (!v) cb(new Error('need value'));
          else cb();
        },
      },
    ];
    const mountOne = (binding: any) =>
      mountApp(ChoyFieldBase as any, {
        props: { binding, renderMode: 'form', rules },
        provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
        slots: {
          edit: () => h(EditStub),
          display: () => h(DisplayStub),
        },
      });
    const a = mountOne(bindingA);
    const b = mountOne(bindingB);
    await flushPromises();
    expect(validators.size).toBe(2);
    a.unmount();
    expect(validators.size).toBe(1);
    const remaining = [...validators.values()][0];
    expect(await remaining()).toBe('');
    b.unmount();
    expect(validators.size).toBe(0);
  });
});

describe('ChoyFieldBase auto renderMode from fieldPresentation', () => {
  afterEach(() => {
    restoreAll();
  });

  test('cell presentation selects table mode', () => {
    installUiStubs();
    installDialogStubs();
    stubSfc(ChoyTableColumn as any, {
      name: 'ChoyTableColumn',
      setup(_p: any, { slots }: any) {
        return () => h('div', { class: 'ov-column-stub' }, slots.default?.({ row: { Id: '1' }, $index: 0 }));
      },
    });
    const m = mountApp(ChoyFieldBase as any, {
      props: {
        binding: makeBinding({ string: 'Name' }, { fieldPresentation: 'cell', isEditMode: false }),
        renderMode: 'auto',
      },
      slots: {
        edit: () => h(EditStub),
        display: () => h(DisplayStub),
      },
    });
    expect(m.q('.choy-field-base__cell')).toBeTruthy();
    expect(m.q('[data-slot="form-item"]')).toBeFalsy();
    m.unmount();
  });

  test('none presentation selects inline mode', () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Name' }, { fieldPresentation: 'none', isEditMode: false }),
      renderMode: 'auto',
    });
    expect(m.q('.choy-field-base__inline')).toBeTruthy();
    expect(m.q('[data-slot="form-item"]')).toBeFalsy();
    m.unmount();
  });

  test('form chrome exposes label for, help describedBy; collapse default skips error reserve', async () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Name', help: 'Help text' }),
        renderMode: 'form',
        id: 'aria-field',
        formItemProps: { class: 'extra-field' },
        showInlineError: true,
      },
      {
        slots: {
          edit: (args: { describedBy?: string; invalid?: boolean; inputId?: string }) =>
            h('input', {
              id: args.inputId,
              class: 'aria-probe',
              'data-describedby': args.describedBy ?? '',
              'data-invalid': String(!!args.invalid),
            }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root).toBeTruthy();
    expect(root?.getAttribute('data-slot')).toBe('field');
    expect(root?.getAttribute('data-orientation')).toBe('horizontal');
    expect(root?.getAttribute('data-inline-error-space')).toBe('collapse');
    expect(root?.className || '').toContain('choy-field-base');
    expect(root?.className || '').toContain('extra-field');
    expect(m.q('[data-slot="form-item"]')).toBeFalsy();
    expect(m.q('.choy-form-item')).toBeFalsy();
    expect(m.q('[data-slot="field-content"]')).toBeTruthy();
    const label = m.q('[data-slot="field-label"]') as HTMLLabelElement | null;
    expect(label?.getAttribute('for')).toBe('aria-field');
    const probe = m.q('input.aria-probe') as HTMLElement | null;
    expect(probe?.id).toBe('aria-field');
    expect(probe?.getAttribute('data-invalid')).toBe('false');
    expect(probe?.getAttribute('data-describedby')).toBe('aria-field-help');
    expect(m.q('.choy-field-base__error-reserve')).toBeFalsy();
    m.unmount();
  });

  test('hideHelp suppresses help tip even when FieldsGet help is set', async () => {
    const m = mountBase({
      binding: makeBinding({ string: 'Code', help: 'Long help text' }),
      renderMode: 'form',
      hideHelp: true,
    });
    expect(m.q('[data-slot="form-help"]')).toBeFalsy();
    m.unmount();
  });

  test('inlineErrorSpace falls back to collapse for unknown values', async () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Name' }),
        renderMode: 'form',
        showInlineError: true,
        inlineErrorSpace: 'nope' as any,
      },
      {
        slots: {
          edit: () => h('input'),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root?.getAttribute('data-inline-error-space')).toBe('collapse');
    m.unmount();
  });

  test('inlineErrorSpace reserve keeps empty error placeholder', async () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Name' }),
        renderMode: 'form',
        showInlineError: true,
        inlineErrorSpace: 'reserve',
      },
      {
        slots: {
          edit: () => h('input', { class: 'reserve-probe' }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root?.getAttribute('data-inline-error-space')).toBe('reserve');
    expect(m.q('.choy-field-base__error-reserve')).toBeTruthy();
    m.unmount();
  });

  test('inlineErrorSpace overlay paints absolute error without reserve', async () => {
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Name' });
    binding.__value.value = '';
    const m = mountBase(
      {
        binding,
        renderMode: 'form',
        showInlineError: true,
        inlineErrorSpace: 'overlay',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (!v) cb(new Error('need value'));
              else cb();
            },
          },
        ],
      },
      {
        provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
        slots: {
          edit: () => h('input', { class: 'overlay-probe' }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    expect(m.q('.choy-field-base__error-reserve')).toBeFalsy();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    const contentBefore = m.q('[data-slot="field-content"]') as HTMLElement | null;
    expect(String(contentBefore?.className || '')).not.toContain('pb-5');
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('need value');
    await flushPromises();
    const contentAfter = m.q('[data-slot="field-content"]') as HTMLElement | null;
    expect(String(contentAfter?.className || '')).not.toContain('pb-5');
    const err = m.q('[data-slot="field-error"]') as HTMLElement | null;
    expect(err?.textContent).toContain('need value');
    expect(String(err?.className || '')).toContain('choy-field-base__error--overlay');
    expect(String(err?.className || '')).toContain('absolute');
    const body = m.q('.choy-field-base__body') as HTMLElement | null;
    expect(String(body?.className || '')).toContain('relative');
    expect(body?.querySelector('[data-slot="field-error"]')).toBe(err);
    m.unmount();
  });

  test('overlay error uses nearest scrollIntoView so nested scrollports are honored', async () => {
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Name' });
    binding.__value.value = '';
    const proto = Element.prototype as any;
    const prevScroll = proto.scrollIntoView;
    const scrollCalls: Array<{ block?: string; inline?: string }> = [];
    proto.scrollIntoView = function scrollIntoView(arg?: ScrollIntoViewOptions | boolean) {
      if (arg && typeof arg === 'object') scrollCalls.push({ block: arg.block, inline: arg.inline });
      else scrollCalls.push({});
    };
    try {
      const m = mountBase(
        {
          binding,
          renderMode: 'form',
          showInlineError: true,
          inlineErrorSpace: 'overlay',
          rules: [
            {
              validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
                if (!v) cb(new Error('scroll me'));
                else cb();
              },
            },
          ],
        },
        {
          provide: { [FIELD_CLIENT_VALIDATORS_KEY as any]: validators },
          slots: {
            edit: () => h('input', { class: 'overlay-scroll-probe' }),
            display: () => h('span'),
          },
        },
      );
      await flushPromises();
      const validate = [...validators.values()][0];
      expect(await validate()).toBe('scroll me');
      await flushPromises();
      await nextTick();
      expect(scrollCalls.length).toBeGreaterThan(0);
      expect(scrollCalls[scrollCalls.length - 1]).toEqual({ block: 'nearest', inline: 'nearest' });
      m.unmount();
    } finally {
      proto.scrollIntoView = prevScroll;
    }
  });

  test('form mode inherits inject overlay without showInlineError', async () => {
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const { FIELD_ERROR_SPACE_KEY } = await import('@/web/web/composables/fieldErrorSpace');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Code' });
    binding.__value.value = '';
    const m = mountBase(
      {
        binding,
        renderMode: 'form',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (!v) cb(new Error('Required'));
              else cb();
            },
          },
        ],
      },
      {
        provide: {
          [FIELD_CLIENT_VALIDATORS_KEY as any]: validators,
          [FIELD_ERROR_SPACE_KEY as any]: 'overlay',
        },
        slots: {
          edit: () => h('input', { class: 'inject-overlay-probe' }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root?.getAttribute('data-inline-error-space')).toBe('overlay');
    expect(m.q('.choy-field-base__error-reserve')).toBeFalsy();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('Required');
    await flushPromises();
    const err = m.q('[data-slot="field-error"]') as HTMLElement | null;
    expect(err?.textContent).toContain('Required');
    expect(String(err?.className || '')).toContain('choy-field-base__error--overlay');
    m.unmount();
  });

  test('prop reserve overrides inject overlay', async () => {
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const { FIELD_ERROR_SPACE_KEY } = await import('@/web/web/composables/fieldErrorSpace');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Name' });
    binding.__value.value = '';
    const m = mountBase(
      {
        binding,
        renderMode: 'form',
        inlineErrorSpace: 'reserve',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (!v) cb(new Error('need reserve'));
              else cb();
            },
          },
        ],
      },
      {
        provide: {
          [FIELD_CLIENT_VALIDATORS_KEY as any]: validators,
          [FIELD_ERROR_SPACE_KEY as any]: 'overlay',
        },
        slots: {
          edit: () => h('input', { class: 'override-probe' }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root?.getAttribute('data-inline-error-space')).toBe('reserve');
    expect(m.q('.choy-field-base__error-reserve')).toBeTruthy();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('need reserve');
    await flushPromises();
    const err = m.q('[data-slot="field-error"]') as HTMLElement | null;
    expect(err?.textContent).toContain('need reserve');
    expect(String(err?.className || '')).not.toContain('choy-field-base__error--overlay');
    expect(String(err?.className || '')).not.toContain('absolute');
    expect(m.q('.choy-field-base__error-reserve')).toBeFalsy();
    m.unmount();
  });

  test('inline mode without showInlineError still hides field errors', async () => {
    const { FIELD_CLIENT_VALIDATORS_KEY } = await import('@/web/web/composables/fieldClientValidation');
    const { FIELD_ERROR_SPACE_KEY } = await import('@/web/web/composables/fieldErrorSpace');
    const validators = new Map<string, () => Promise<string>>();
    const binding = makeBinding({ string: 'Name' }, { fieldPresentation: 'none' });
    binding.__value.value = '';
    const m = mountBase(
      {
        binding,
        renderMode: 'inline',
        rules: [
          {
            validator: (_r: unknown, v: unknown, cb: (e?: Error) => void) => {
              if (!v) cb(new Error('need value'));
              else cb();
            },
          },
        ],
      },
      {
        provide: {
          [FIELD_CLIENT_VALIDATORS_KEY as any]: validators,
          [FIELD_ERROR_SPACE_KEY as any]: 'overlay',
        },
        slots: {
          edit: () => h('input', { class: 'inline-silent-probe' }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const validate = [...validators.values()][0];
    expect(await validate()).toBe('need value');
    await flushPromises();
    expect(m.q('[data-slot="field-error"]')).toBeFalsy();
    m.unmount();
  });

  test('form orientation prop switches data-orientation to vertical', async () => {
    const m = mountBase(
      {
        binding: makeBinding({ string: 'Name' }),
        renderMode: 'form',
        orientation: 'vertical',
      },
      {
        slots: {
          edit: () => h('input', { class: 'orient-probe' }),
          display: () => h('span'),
        },
      },
    );
    await flushPromises();
    const root = m.q('[data-anchor="choy.field-base"]') as HTMLElement | null;
    expect(root?.getAttribute('data-orientation')).toBe('vertical');
    expect(m.q('input.orient-probe')).toBeTruthy();
    m.unmount();
  });
});
