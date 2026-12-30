<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Title"
    :action-ids="{
      create: sandboxRecordActions.create,
      edit: sandboxRecordActions.edit,
      copy: sandboxRecordActions.copy,
      delete: sandboxRecordActions.delete,
    }"
    v-on="$attrs"
  >
    <!--
      Workflow CTAs → Form statusbar left (display only; side-path UpdateById).
      Progress ribbon → right (stays in edit/create; default non-clickable identity).
      Stage writes in edit: sheet State selection; display: buttons below.
    -->
    <template #statusbar-buttons="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading"
        data-testid="sandbox-form-demo-dialog"
        @execute="openDemoDialog(formData, slotRecordId)"
      >
        {{ _t('Open demo dialog') }}
      </ChoyAction>
      <ChoyAction
        v-if="!loading && showMarkOpen(formData, slotRecordId)"
        data-testid="sandbox-mark-open"
        :busy="stateBusy"
        @execute="() => void markState(slotRecordId, 'open')"
      >
        <ChevronRight class="size-4" aria-hidden="true" />
        {{ _t('Mark Open') }}
      </ChoyAction>
      <ChoyAction
        v-if="!loading && showMarkDone(formData, slotRecordId)"
        data-testid="sandbox-mark-done"
        :busy="stateBusy"
        @execute="() => void markState(slotRecordId, 'done')"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Mark Done') }}
      </ChoyAction>
      <ChoyAction
        v-if="!loading && showResetDraft(formData, slotRecordId)"
        data-testid="sandbox-reset-draft"
        :busy="stateBusy"
        @execute="() => void markState(slotRecordId, 'draft')"
      >
        <RotateCcw class="size-4" aria-hidden="true" />
        {{ _t('Reset to Draft') }}
      </ChoyAction>
    </template>

    <template #statusbar-status>
      <ChoyStatusbarField :store="store" prop="Progress" />
    </template>

    <!--
      Padless ChoySections (not nested cards). Onchange demo tip is a footer footnote.
      ChoyGrid defaults to container 421 (omit span = one field slot).
      Use :span="12" for full-bleed; object span for custom bands; :responsive="false" to freeze.
      Label gutter is per ChoyCol (contents + max-content); keep one field per Col for 421 demos.
    -->
    <div data-anchor="choy.form.sheet" class="min-h-full">
    <div data-testid="sandbox-record-form-identity">
      <ChoyFormSheetHeader>
        <template #title>
          <ChoyVarcharField
            :store="store"
            prop="Title"
            hide-label
            hide-help
            :show-word-limit="false"
            fit-width
          />
        </template>
      </ChoyFormSheetHeader>
    </div>
    <ChoySection :title="_t('Identity')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyCharField :store="store" prop="NameChar" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Title" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="Code" :copyable="true" />
        </ChoyCol>
        <ChoyCol>
          <ChoyBooleanField :store="store" prop="IsActive" widget="switch" />
        </ChoyCol>
        <ChoyCol>
          <ChoyIntField :store="store" prop="Sequence" />
        </ChoyCol>
        <ChoyCol>
          <ChoySelectionField :store="store" prop="State" />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyTextField :store="store" prop="Notes" orientation="vertical" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Numbers')">
      <ChoyGrid>
        <ChoyCol>
          <ChoyIntField :store="store" prop="IntValue" />
        </ChoyCol>
        <ChoyCol>
          <ChoyBigintField :store="store" prop="BigintValue" />
        </ChoyCol>
        <ChoyCol>
          <ChoyNumberField :store="store" prop="NumberValue" />
        </ChoyCol>
        <ChoyCol>
          <ChoyDecimalField :store="store" prop="DecimalValue" />
        </ChoyCol>
        <ChoyCol>
          <ChoyManyToOneIdField
            :store="store"
            prop="CurrencyId"
            :searchView="CurrencyListView"
            :search-view-title="_t('Select Currency')"
          />
        </ChoyCol>
        <ChoyCol>
          <ChoyMonetaryField :store="store" prop="Amount" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Temporal')">
      <!-- Object span: container bands (not viewport) — three columns when wide. -->
      <ChoyGrid>
        <ChoyCol :span="{ base: 12, md: 6, lg: 4 }">
          <ChoyDateField :store="store" prop="DateValue" />
        </ChoyCol>
        <ChoyCol :span="{ base: 12, md: 6, lg: 4 }">
          <ChoyDatetimeField :store="store" prop="DatetimeValue" mode="datetime" />
        </ChoyCol>
        <ChoyCol :span="{ base: 12, md: 6, lg: 4 }">
          <ChoyTimeField :store="store" prop="TimeValue" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Rich Content')">
      <ChoyGrid>
        <ChoyCol :span="12">
          <ChoyHtmlField :store="store" prop="BodyHtml" orientation="vertical" />
        </ChoyCol>
        <ChoyCol :span="{ base: 12, md: 6, lg: 6 }">
          <ChoyBinaryField :store="store" prop="Attachment" />
        </ChoyCol>
        <ChoyCol :span="{ base: 12, md: 6, lg: 6 }">
          <ChoyImageField :store="store" prop="Image" />
        </ChoyCol>
        <ChoyCol :span="{ base: 12, md: 6, lg: 6 }">
          <ChoyJsonField :store="store" prop="JsonPayload" />
        </ChoyCol>
        <ChoyCol :span="{ base: 12, md: 6, lg: 6 }">
          <ChoyPropertiesField :store="store" prop="Properties" />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Depth')">
      <ChoyGrid>
        <!-- Numeric span = lg target; scales up under 421 (6→12→12). -->
        <ChoyCol :span="6">
          <ChoyVarcharField :store="store" prop="CompanyNote" />
        </ChoyCol>
        <ChoyCol :span="6">
          <ChoyManyToOneIdField
            :store="store"
            prop="CompanyId"
            :searchView="CompanyListView"
            :search-view-title="_t('Select Company')"
          />
        </ChoyCol>
        <ChoyCol>
          <ChoyIntField :store="store" prop="LineCount" :readonly="true" />
        </ChoyCol>
        <ChoyCol>
          <ChoyVarcharField :store="store" prop="CategoryName" :readonly="true" />
        </ChoyCol>
        <ChoyCol :span="6">
          <ChoyManyToOneField :store="store" prop="PrimaryLineId" :readonly="true">
            <ChoyVarcharField :store="store" prop="PrimaryLineId.Name" />
          </ChoyManyToOneField>
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <ChoySection :title="_t('Relations')">
      <ChoyGrid>
        <ChoyCol :span="6">
          <ChoyManyToOneField
            :store="store"
            prop="CategoryId"
            :searchView="SandboxCategoryListView"
            :search-view-title="_t('Select Category')"
          >
            <ChoyVarcharField :store="store" prop="CategoryId.Name" />
          </ChoyManyToOneField>
        </ChoyCol>
        <ChoyCol :span="6">
          <ChoyManyToOneIdField
            :store="store"
            prop="CategoryRefId"
            :searchView="SandboxCategoryListView"
            :search-view-title="_t('Select Category Ref')"
          />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyManyToManyField
            :store="store"
            prop="Tags"
            :search-list="SandboxTagListView"
            :search-view-title="_t('Select Tags')"
          >
            <ChoyVarcharField :store="store" prop="Tags.Name" />
            <ChoyVarcharField :store="store" prop="Tags.Code" />
          </ChoyManyToManyField>
        </ChoyCol>
        <ChoyCol :span="12">
          <!--
            ManyToManyIds is string[] on the parent, so TagTableRefIds.Name is not a FieldPath.
            Nested columns bind via field-prefix + row; type the column store as the target model.
          -->
          <ChoyManyToManyIdsField
            :store="store"
            prop="TagTableRefIds"
            :search-list="SandboxTagListView"
            :search-view-title="_t('Select Tag Ref Table')"
          >
            <template #default="{ refStore }">
              <ChoyVarcharField :store="(refStore as ModelStore<SandboxTag> | undefined)" prop="Name" />
              <ChoyVarcharField :store="(refStore as ModelStore<SandboxTag> | undefined)" prop="Code" />
            </template>
          </ChoyManyToManyIdsField>
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyManyToManyTagsField
            :store="store"
            prop="TagChips"
            :search-list="SandboxTagListView"
            :search-view-title="_t('Select Tag Chips')"
            :tag-label-field="['Name', 'Code', 'Id']"
          />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyManyToManyIdsTagsField
            :store="store"
            prop="TagRefIds"
            :search-list="SandboxTagListView"
            :search-view-title="_t('Select Tag Refs')"
            :tag-label-field="['Name', 'Code', 'Id']"
          />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyManyToManyTreeField
            :store="store"
            prop="Categories"
            :label="_t('Categories')"
            :lazy="false"
            :max-depth="0"
            children-field="Children"
            order-field="Code"
            :root-condition="{
              And: [['ParentId', 'is', null]],
            }"
            :default-expand-all="true"
            :check-strictly="false"
          />
        </ChoyCol>
        <ChoyCol :span="12">
          <ChoyManyToManyIdsTreeField
            :store="store"
            prop="CategoryPathIds"
            :label="_t('Category Path')"
            :lazy="false"
            :max-depth="0"
            children-field="Children"
            :root-condition="{
              And: [['ParentId', 'is', null]],
            }"
            :default-expand-all="true"
            :check-strictly="false"
          />
        </ChoyCol>
      </ChoyGrid>
    </ChoySection>

    <aside
      class="mt-8 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground"
      data-testid="sandbox-onchange-hint"
    >
      {{
        _t(
          'Onchange: Active/State warn → toast; State disables Progress statusbar clicks (options stay visible); Currency/Category rewrite values; negative Int Value → field error; Line Quantity silently clamps to 1…999 (no toast).',
        )
      }}
    </aside>
    <ChoySection>
      <div class="flex flex-col gap-4">
        <SandboxLinesVirtTools :store="store" />
        <ChoyTabs v-model="linesTab">
          <ChoyTab :label="_t('Lines (table)')" value="lines-table" data-testid="sandbox-record-form-lines-table-tab">
            <ChoyOneToManyField
              :store="store"
              prop="Lines"
              hide-label
              :default-record="defaultLineRecord"
              :form-view="SandboxLineFormView"
              :create-dialog-title="_t('New Line')"
              :edit-dialog-title="_t('Edit Line')"
              :display-dialog-title="_t('View Line')"
            >
              <ChoyVarcharField :store="store" prop="Lines.Name" />
              <ChoyIntField :store="store" prop="Lines.Quantity" />
              <ChoySelectionField :store="store" prop="Lines.State" />
              <ChoyIntField :store="store" prop="Lines.Sequence" />
            </ChoyOneToManyField>
          </ChoyTab>
          <ChoyTab :label="_t('Lines (kanban)')" value="lines-kanban" data-testid="sandbox-record-form-lines-kanban-tab">
            <ChoyOneToManyKanbanField
              :store="store"
              prop="Lines"
              hide-label
              card-title-field="Name"
              card-subtitle-field=""
              :fields="['Quantity', 'State']"
              :default-record="defaultLineRecord"
              :form-view="SandboxLineFormView"
              :create-dialog-title="_t('New Line')"
              :edit-dialog-title="_t('Edit Line')"
              :display-dialog-title="_t('View Line')"
            >
              <template #card="{ item }">
                <div class="flex flex-col gap-1 text-xs">
                  <div class="truncate text-sm font-medium">{{ item?.Name || _t('Unnamed Line') }}</div>
                  <div class="text-muted-foreground">
                    {{ _t('Qty') }} {{ item?.Quantity ?? 0 }}
                    <span class="text-muted-foreground/60"> · </span>
                    {{ item?.State || '—' }}
                  </div>
                </div>
              </template>
            </ChoyOneToManyKanbanField>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="sandbox-record-form-audit-tab" />
        </ChoyTabs>
      </div>
    </ChoySection>
    </div>

    <template #footer>
      <ChoyComments :store="store" prop="Comments" />
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronRight, CircleCheck, RotateCcw } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SandboxRecord from '@/sandbox/service/models/sandbox_record';
import type SandboxLine from '@/sandbox/service/models/sandbox_line';
import type SandboxTag from '@/sandbox/service/models/sandbox_tag';
import CompanyListView from '@/base/web/views/CompanyListView.vue';
import CurrencyListView from '@/base/web/views/CurrencyListView.vue';
import SandboxCategoryListView from './SandboxCategoryListView.vue';
import SandboxTagListView from './SandboxTagListView.vue';
import SandboxLineFormView from './SandboxLineFormView.vue';
import SandboxLinesVirtTools from './SandboxLinesVirtTools.vue';
import { usePermission } from '@/auth/web/composables/usePermission';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyAction,
  ChoyBigintField,
  ChoyBinaryField,
  ChoyBooleanField,
  ChoyComments,
  ChoyCharField,
  ChoyCol,
  ChoyDateField,
  ChoyDatetimeField,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyHtmlField,
  ChoyImageField,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToManyField,
  ChoyManyToManyIdsField,
  ChoyManyToManyIdsTagsField,
  ChoyManyToManyIdsTreeField,
  ChoyManyToManyTagsField,
  ChoyManyToManyTreeField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyMonetaryField,
  ChoyNumberField,
  ChoyOneToManyField,
  ChoyOneToManyKanbanField,
  ChoyPropertiesField,
  ChoySection,
  ChoySelectionField,
  ChoyStatusbarField,
  ChoyTab,
  ChoyTabs,
  ChoyTextField,
  ChoyTimeField,
  ChoyVarcharField,
  openDialog,
  useFormWorkflowAction,
  type ChoyViewMode as ViewMode,
} from '@/web';
import SandboxRecordDemoDialog from '../dialogs/SandboxRecordDemoDialog.vue';
import { sandboxRecordActions } from './sandbox_record_actions';

defineOptions({ name: 'SandboxRecordFormView', inheritAttrs: true });
const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxRecordFormView' });
const linesTab = ref('lines-table');
const formViewRef = ref<{
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => ViewMode;
} | null>(null);
const { busy: stateBusy, run: runStateWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'display',
  errorMessage: err =>
    err instanceof Error ? err.message : String(err || _t('Failed to update state')),
});

type WorkflowState = 'draft' | 'open' | 'done';

const props = defineProps<{
    store?: ModelStore<SandboxRecord>;
    recordId?: string;
    initialValues?: Partial<SandboxRecord>;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'SandboxRecordFormView');
const { recordId, initialValues, viewMode } = props;
const { canAction } = usePermission();

const canWriteRecord = computed(() => canAction(sandboxRecordActions.edit));

/** Normalize State/Progress into draft | open | done. */
function resolveWorkflowState(formData: Partial<SandboxRecord> | undefined): WorkflowState {
  const raw = String(formData?.State ?? formData?.Progress ?? 'draft').trim() || 'draft';
  if (raw === 'open' || raw === 'done') return raw;
  return 'draft';
}

/** Show Mark Open when the saved record is still draft. */
function showMarkOpen(formData: Partial<SandboxRecord> | undefined, slotRecordId: string | undefined): boolean {
  return canWriteRecord.value && !!String(slotRecordId || '').trim() && resolveWorkflowState(formData) === 'draft';
}

/** Show Mark Done when the saved record is open. */
function showMarkDone(formData: Partial<SandboxRecord> | undefined, slotRecordId: string | undefined): boolean {
  return canWriteRecord.value && !!String(slotRecordId || '').trim() && resolveWorkflowState(formData) === 'open';
}

/** Show Reset to Draft when the saved record is done. */
function showResetDraft(formData: Partial<SandboxRecord> | undefined, slotRecordId: string | undefined): boolean {
  return canWriteRecord.value && !!String(slotRecordId || '').trim() && resolveWorkflowState(formData) === 'done';
}

/** Persist State and Progress together from the form statusbar. */
async function markState(slotRecordId: string | undefined, next: WorkflowState): Promise<void> {
  const id = String(slotRecordId || '').trim();
  if (!id) return;
  // UpdateById does not run @Onchange; mirror Progress so statusbar matches State.
  await runStateWorkflow(async () => {
    await store.UpdateById(id, { State: next, Progress: next } as Partial<SandboxRecord>);
  });
}

/** Open the kitchen-sink demo dialog for the current record. */
function openDemoDialog(
  formData: Partial<SandboxRecord> | undefined,
  slotRecordId: string | undefined,
): void {
  const recordId = String(slotRecordId || '').trim();
  const title = String(formData?.Title ?? '').trim();
  const nameChar = String(formData?.NameChar ?? '').trim();
  openDialog({
    component: SandboxRecordDemoDialog,
    props: {
      recordId,
      summary: title || nameChar,
    },
  });
}

const defaultLineRecord = computed((): Partial<SandboxLine> => ({
  Name: '',
  Quantity: 1,
  State: 'todo',
  Sequence: 10,
}));
</script>
