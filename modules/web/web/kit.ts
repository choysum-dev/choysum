// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Public Choy UI kit surface (no app instance).
 * Domain modules import Choy* names from `@/web` (re-exports this file).
 * Never import ui/*, internal/*, Reka, Unovis, or TanStack from domain code.
 */

export { default as ChoyLayout } from './components/layout/ChoyLayout.vue';
export { default as ChoyPage } from './components/layout/ChoyPage.vue';
export { default as ChoyPageIoMenu } from './components/layout/ChoyPageIoMenu.vue';
export { default as ChoyActionTray } from './components/layout/ChoyActionTray.vue';
export {
  ChoyActionChromeKey,
  ChoyActionChromeZones,
  type ChoyActionChrome,
  type ChoyActionChromeSize,
  type ChoyActionChromeVariant,
  type ChoyActionChromeZone,
} from './composables/choyActionChrome';
export { default as ChoyConfirmHost } from './components/layout/ChoyConfirmHost.vue';
export { default as ChoyDialogHost } from './components/layout/ChoyDialogHost.vue';
export { default as ChoySkeleton } from './components/layout/ChoySkeleton.vue';
export { default as ChoyEmpty } from './components/layout/ChoyEmpty.vue';
export { default as ChoySpinner } from './components/layout/ChoySpinner.vue';
export { default as ChoyProgress } from './components/layout/ChoyProgress.vue';
export { default as ChoyBadge } from './components/layout/ChoyBadge.vue';
export { default as ChoyCard } from './components/layout/ChoyCard.vue';
export { default as ChoySection } from './components/layout/ChoySection.vue';
export { default as ChoyFormSheetHeader } from './components/layout/ChoyFormSheetHeader.vue';
export { default as ChoyCollapsible } from './components/layout/ChoyCollapsible.vue';
export { default as ChoyTree } from './components/layout/ChoyTree.vue';
export type {
  ChoyTreeMode,
  ChoyTreeDensity,
  ChoyTreePropsMap,
  ChoyTreeSelectableFn,
  ChoyTreeLoadFn,
  ChoyTreeNodeProxy,
} from './components/layout/ChoyTree.vue';
export { default as ChoyModelTree } from './components/layout/ChoyModelTree.vue';
export { default as ChoySplitPane } from './components/layout/ChoySplitPane.vue';
export { default as ChoyTreeLayout } from './components/layout/ChoyTreeLayout.vue';
export { default as ChoyGrid } from './components/layout/ChoyGrid.vue';
export { default as ChoyCol } from './components/layout/ChoyCol.vue';
export { default as ChoyTabs } from './components/layout/ChoyTabs.vue';
export { default as ChoyTab } from './components/layout/ChoyTab.vue';
export { default as ChoyStepper } from './components/layout/ChoyStepper.vue';
export type { ChoyStepperStep } from './components/layout/ChoyStepper.vue';
export { default as ChoyButton } from './components/button/ChoyButton.vue';
export { default as ChoyButtonGroup } from './components/button/ChoyButtonGroup.vue';
export { default as ChoyAction } from './components/button/ChoyAction.vue';
export type { ChoyActionAs } from './composables/choyActionAs';
export { ChoyActionAsKey } from './composables/choyActionAs';
export type { ChoyActionConfirm } from './composables/useChoyActionPolicy';
export {
  runViewWorkflowAction,
  useFormWorkflowAction,
  useListWorkflowAction,
} from './composables/viewWorkflowAction';
export type {
  FormWorkflowFormApi,
  FormWorkflowReload,
  ListWorkflowListApi,
  ListWorkflowReload,
  UseFormWorkflowActionOpts,
  UseListWorkflowActionOpts,
  ViewWorkflowErrorMessage,
} from './composables/viewWorkflowAction';
export { default as ChoyInput } from './components/vendor/ui/input/Input.vue';
export { default as ChoyCheckbox } from './components/vendor/ui/checkbox/Checkbox.vue';
export {
  Field as ChoyField,
  FieldDescription as ChoyFieldDescription,
  FieldError as ChoyFieldError,
  FieldLabel as ChoyFieldLabel,
} from './components/vendor/ui/field';
export { default as ChoyFieldGroup } from './components/field/ChoyFieldGroup.vue';
export { default as ChoyMessagePanel } from './components/layout/ChoyMessagePanel.vue';
export { default as ChoyConnectivityPill } from './components/layout/ChoyConnectivityPill.vue';
export { default as ChoyCommandPalette } from './components/layout/ChoyCommandPalette.vue';
export { default as ChoySidebarNav } from './components/layout/ChoySidebarNav.vue';
export { default as ChoyCollapsedIdentityTipHost } from './components/layout/ChoyCollapsedIdentityTipHost.vue';
export {
  SidebarProvider as ChoySidebarProvider,
  SidebarMenu as ChoySidebarMenu,
  SidebarMenuButton as ChoySidebarMenuButton,
  SidebarMenuItem as ChoySidebarMenuItem,
  useSidebar as useChoySidebar,
} from './components/vendor/ui/sidebar/index';
export { resolveCompanyLogoUrl, productLogoUrl } from './utils/resolveCompanyLogoUrl';

export {
  Avatar as ChoyAvatar,
  AvatarFallback as ChoyAvatarFallback,
  AvatarImage as ChoyAvatarImage,
} from './components/vendor/ui/avatar';
export {
  DropdownMenu as ChoyDropdownMenu,
  DropdownMenuContent as ChoyDropdownMenuContent,
  DropdownMenuGroup as ChoyDropdownMenuGroup,
  DropdownMenuItem as ChoyDropdownMenuItem,
  DropdownMenuLabel as ChoyDropdownMenuLabel,
  DropdownMenuSeparator as ChoyDropdownMenuSeparator,
  DropdownMenuSub as ChoyDropdownMenuSub,
  DropdownMenuSubContent as ChoyDropdownMenuSubContent,
  DropdownMenuSubTrigger as ChoyDropdownMenuSubTrigger,
  DropdownMenuTrigger as ChoyDropdownMenuTrigger,
} from './components/vendor/ui/dropdown-menu';
export {
  Popover as ChoyPopover,
  PopoverContent as ChoyPopoverContent,
  PopoverTrigger as ChoyPopoverTrigger,
} from './components/vendor/ui/popover';
export {
  Tooltip as ChoyTooltip,
  TooltipContent as ChoyTooltipContent,
  TooltipProvider as ChoyTooltipProvider,
  TooltipTrigger as ChoyTooltipTrigger,
} from './components/vendor/ui/tooltip';
export {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogDescription,
  ChoyDialogError,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from './components/layout/choyDialog';
export { stripConnectErrorMessage } from './composables/stripConnectErrorMessage';
export {
  ChoySheet,
  ChoySheetContent,
  ChoySheetDescription,
  ChoySheetHeader,
  ChoySheetTitle,
  ChoySheetTrigger,
  ChoySheetClose,
} from './components/layout/choySheet';

export { createUiModelStore } from './stores/uiModelStore';
export type {
  CreateUiModelStoreOptions,
  UiModelFieldDef,
  UiModelFieldType,
  UiModelStore,
} from './stores/uiModelStore';
export { default as ChoyFormView } from './components/view/ChoyFormView.vue';
export { default as ChoyFormAuditSection } from './components/view/ChoyFormAuditSection.vue';
export { default as ChoyFormAuditTab } from './components/view/ChoyFormAuditTab.vue';
export { default as ChoySettingsView } from './components/view/ChoySettingsView.vue';
export { default as ChoyListView } from './components/view/ChoyListView.vue';
export type { RowEventPayload } from './components/view/listViewTypes';
export { default as ChoyKanbanView } from './components/view/ChoyKanbanView.vue';
export { default as ChoyChartView } from './components/view/ChoyChartView.vue';
export { default as ChoySearchView } from './components/view/ChoySearchView.vue';
export { default as ChoyViewBase } from './components/view/ChoyViewBase.vue';
export type { ChoyViewBaseTitleActionsIo } from './components/view/ChoyViewBase.vue';
export { default as ChoyViewOverflowRefreshItem } from './components/view/ChoyViewOverflowRefreshItem.vue';
export { useViewTitleOverflow } from './components/view/useViewTitleOverflow';
export { useCollectionBusyMode } from './components/view/useCollectionBusyMode';
export { useControllerSoftFailSurface } from './components/view/useControllerSoftFailSurface';
export { useDetailPathRecordSetHygiene } from './components/view/useDetailPathRecordSetHygiene';
export { useDetailPathCollectionSoftRefresh } from './components/view/useDetailPathCollectionSoftRefresh';
export { default as ChoyViewContainer } from './components/view/ChoyViewContainer.vue';
export { default as ChoyViewActionBar } from './components/view/ChoyViewActionBar.vue';
export { default as ChoyViewBusyHost } from './components/view/ChoyViewBusyHost.vue';
export { default as ChoyViewSwitcher } from './components/view/ChoyViewSwitcher.vue';
export type { ChoyViewSwitcherOption } from './components/view/ChoyViewSwitcher.vue';
export type {
  ChoyViewSwitcherKind,
  ChoyViewSwitcherPreset,
  ChoyViewSwitcherResolvedOption,
} from './components/view/choyViewSwitcherPresets';
export {
  getChoyViewSwitcherPreset,
  listChoyViewSwitcherPresetIds,
  registerChoyViewSwitcherPreset,
  resolveChoyViewSwitcherOptions,
} from './components/view/choyViewSwitcherPresets';
export { default as ChoyPagination } from './components/view/ChoyPagination.vue';
export { default as ChoyFormPager } from './components/view/ChoyFormPager.vue';
export { default as ChoyBreadcrumb } from './components/view/ChoyBreadcrumb.vue';
export { default as ChoyViewScope } from './components/view/ChoyViewScope.vue';
export { default as ChoyStatBox } from './components/button/ChoyStatBox.vue';
export { default as ChoyStatInfo } from './components/button/ChoyStatInfo.vue';
export { default as ChoyTableColumn } from './components/table/ChoyTableColumn.vue';
export { default as ChoyTableHost } from './components/internal/ChoyTableHost.vue';
export type { ChoyBreadcrumbItem } from './components/view/ChoyBreadcrumb.vue';
export type { ViewMode as ChoyViewMode, ViewKindId as ChoyViewKindId } from './components/view/ChoyViewScope.vue';
export type { FieldPresentation as ChoyFieldPresentation } from './components/view/viewKinds';
export {
  registerViewKind,
  getViewKind,
  registerBuiltinViewKinds,
} from './components/view/viewKinds';
export {
  useProvideViewScope,
  useViewScope,
  VIEW_SCOPE_KEY,
} from './components/view/viewScopeKeys';
export {
  buildChoySearchQuery,
  filterRowsByKeyword,
  normalizeChoySearchKeyword,
  type ChoySearchFilter,
  type ChoySearchQuery,
} from './components/view/searchViewHelpers';
export {
  clampChoyPage,
  choyPageOffset,
  choyTotalPages,
} from './components/view/paginationHelpers';
export {
  applyChoyKanbanMove,
  CHOY_KANBAN_FLAT_LANE_KEY,
  choyKanbanLaneRemain,
  formatChoyKanbanLoadMoreLabel,
  groupRowsIntoChoyKanbanLanes,
  isChoyKanbanFlatBoard,
  normalizeChoyKanbanLaneKey,
  resolveChoyKanbanCardId,
  resolveChoyKanbanLaneRemain,
  type ChoyKanbanCard,
  type ChoyKanbanLane,
  type ChoyKanbanLoadMore,
  type ChoyKanbanMove,
} from './components/view/kanbanViewHelpers';
export {
  createLaneSyncGate,
  finishInitialKanbanLoad,
  shouldRecoverStaleKanbanSearch,
  shouldRestoreKanbanMove,
} from './components/view/kanbanStoreHelpers';
export {
  finishInitialSearchBoundLoad,
  shouldDeferToSearchFirstFrame,
  shouldDeferViewFirstFrame,
  type DeferToSearchFirstFrameOpts,
} from './components/view/viewFirstFrame';
export {
  useSearchFirstFrameHost,
  useSearchFirstFrameReporter,
  SearchFirstFrameKey,
  type SearchFirstFrameGate,
  type SearchFirstFramePhase,
} from './components/view/search/searchFirstFrame';
export { useChoyKanbanStoreEngine } from './composables/useChoyKanbanStoreEngine';
export type { ChoyKanbanStoreEngineOptions } from './composables/useChoyKanbanStoreEngine';
export {
  applyChoyViewRouteGroups,
  normalizeChoyViewRoutePath,
  resolveChoyViewRouteDefaultGroups,
  resolveChoyViewRouteKind,
  resolveChoyViewRoutePath,
  routeShouldKeepAlive,
  useChoyViewRouteSwitch,
} from './composables/useChoyViewRouteSwitch';
export type {
  ChoyViewRouteMeta,
  UseChoyViewRouteSwitchOptions,
  UseChoyViewRouteSwitchResult,
} from './composables/useChoyViewRouteSwitch';
export {
  availableChartTypes,
  resolveChartAdapter,
  chartTypeRegistry,
  CHOY_CHART_DEFAULT_PALETTE,
} from './components/view/chart/chartTypeAdapter';
export type {
  ChartBuildContext,
  ChartSupportContext,
  ChoyChartKind,
  ChoyChartSeries,
  ChoyChartSort,
  ChoyChartSpec,
  IChartTypeAdapter,
} from './components/view/chart/chartTypeAdapter';
export {
  chartSpecToPieRows,
  chartSpecToXyRows,
  normalizeSeriesToPercent,
  sortChartCategories,
} from './components/view/chartViewHelpers';
export type {
  ChoyChartItemClickPayload,
  ChoyChartMetricOption,
} from './components/view/chartViewHelpers';
export { groupRowsToChartSeries } from './components/view/chartStoreHelpers';

export { default as ChoyFieldBase } from './components/field/ChoyFieldBase.vue';
export type {
  ChoyInlineErrorSpace,
  FieldStateExpr,
  FormItemProps,
} from './components/field/ChoyFieldBase.vue';
export { default as ChoyVarcharField } from './components/field/ChoyVarcharField.vue';
export { default as ChoyCharField } from './components/field/ChoyCharField.vue';
export { default as ChoyTextField } from './components/field/ChoyTextField.vue';
export { default as ChoyIntField } from './components/field/ChoyIntField.vue';
export { default as ChoyBigintField } from './components/field/ChoyBigintField.vue';
export { default as ChoyNumberField } from './components/field/ChoyNumberField.vue';
export { default as ChoyDecimalField } from './components/field/ChoyDecimalField.vue';
export { default as ChoyMonetaryField } from './components/field/ChoyMonetaryField.vue';
export { default as ChoyBooleanField } from './components/field/ChoyBooleanField.vue';
export { default as ChoySelectionField } from './components/field/ChoySelectionField.vue';
export { default as ChoyStatusbarField } from './components/field/ChoyStatusbarField.vue';
export { default as ChoyDateField } from './components/field/ChoyDateField.vue';
export { default as ChoyDatetimeField } from './components/field/ChoyDatetimeField.vue';
export { default as ChoyTimeField } from './components/field/ChoyTimeField.vue';
export { default as ChoyManyToOneField } from './components/field/ChoyManyToOneField.vue';
export { default as ChoyManyToOneIdField } from './components/field/ChoyManyToOneIdField.vue';
export { default as ChoyReferenceField } from './components/field/ChoyReferenceField.vue';
export { default as ChoyManyToManyField } from './components/field/ChoyManyToManyField.vue';
export { default as ChoyManyToManyTagsField } from './components/field/ChoyManyToManyTagsField.vue';
export { default as ChoyManyToManyTreeField } from './components/field/ChoyManyToManyTreeField.vue';
export { default as ChoyManyToManyIdsField } from './components/field/ChoyManyToManyIdsField.vue';
export { default as ChoyManyToManyIdsTagsField } from './components/field/ChoyManyToManyIdsTagsField.vue';
export { default as ChoyManyToManyIdsTreeField } from './components/field/ChoyManyToManyIdsTreeField.vue';
export { default as ChoyOneToManyField } from './components/field/ChoyOneToManyField.vue';
export { default as ChoyOneToManyKanbanField } from './components/field/ChoyOneToManyKanbanField.vue';
export { default as ChoyManyToManyKanbanField } from './components/field/ChoyManyToManyKanbanField.vue';
export { default as ChoyBinaryField } from './components/field/ChoyBinaryField.vue';
export { default as ChoyImageField } from './components/field/ChoyImageField.vue';
export { default as ChoyHtmlField } from './components/field/ChoyHtmlField.vue';
export { default as ChoyJsonField } from './components/field/ChoyJsonField.vue';
export { default as ChoyPropertiesField } from './components/field/ChoyPropertiesField.vue';
export { default as ChoyPropertiesDefinitionField } from './components/field/ChoyPropertiesDefinitionField.vue';
export { default as ChoyPropertiesDefinitionItemDialog } from './components/field/ChoyPropertiesDefinitionItemDialog.vue';
export { default as ChoyPropertiesDefinitionSelectionEditor } from './components/field/ChoyPropertiesDefinitionSelectionEditor.vue';
export { default as ChoyVirtualField } from './components/field/ChoyVirtualField.vue';
export { default as ChoySlotField } from './components/field/ChoySlotField.vue';
export { default as ChoyFieldTranslationsDialog } from './components/field/ChoyFieldTranslationsDialog.vue';
export { default as ChoyFieldCompanyValuesDialog } from './components/field/ChoyFieldCompanyValuesDialog.vue';
export {
  formatChoyMonetary,
  parseChoyNumber,
  resolveChoyFieldVisible,
  resolveChoyMonetaryPrecision,
  resolveChoyNumberDraftText,
  roundChoyDecimal,
  type ChoySelectionOption,
} from './components/field/fieldHelpers';
export {
  sanitizeHtmlForClient,
  htmlToPlaintext,
  normalizeHtmlForStore,
} from './components/field/htmlHelpers';
export {
  normalizeChoyJsonIncoming,
  stringifyChoyJson,
  tryParseChoyJson,
  type ChoyJsonValue,
} from './components/field/jsonFieldHelpers';
export {
  buildFullPropertiesMap,
  filterRenderablePropertyItems,
  writePropertyValue,
  type PropertiesMap,
} from './components/field/propertiesHelpers';
export type { ChoyBinaryValue } from './components/field/fieldHelpers';
export type { ChoyImageValue } from './components/field/fieldHelpers';
export type { ChoyTranslationRow } from './components/field/ChoyFieldTranslationsDialog.vue';
export type { ChoyCompanyValueRow } from './components/field/ChoyFieldCompanyValuesDialog.vue';
export type {
  ChoyManyToManyWidget,
  ChoyManyToManyTreeNode,
  ChoyOneToManyWidget,
} from './components/field/choyRelationFieldTypes';

export { default as ChoyComments } from './components/comments/ChoyComments.vue';
export { default as ChoyCommentComposer } from './components/comments/ChoyCommentComposer.vue';
export { default as ChoyCommentsTimeline } from './components/comments/ChoyCommentsTimeline.vue';
export { default as ChoyCommentsFollowerBar } from './components/comments/ChoyCommentsFollowerBar.vue';
export { default as ChoyCommentItem } from './components/comments/ChoyCommentItem.vue';
export { default as ChoyCommentsEventItem } from './components/comments/ChoyCommentsEventItem.vue';
export {
  formatChoyRelativeTime,
  formatChoyUtcIso,
  formatRecordEventSummary,
  formatTrackedDisplay,
  listRecordEventChanges,
  resolveChoyCommentsAuthorLabel,
} from './components/comments/commentsHelpers';
export {
  compareCommentsTimelineEntries,
  foldRecordEventChangeSets,
  mergeCommentsTimeline,
  parseCommentsTimestamp,
} from './components/comments/mergeCommentsTimeline';
export type {
  CommentsRecordEventChange,
  CommentsRecordEventEntry,
  CommentsRecordEventRow,
  CommentMessageEntry,
  CommentMessageRow,
  CommentsTimelineEntry,
} from './components/comments/commentsTypes';
export { ChoyMessage, useChoyMessage } from './composables/useChoyMessage';
export type { ChoyMessageLevel, ChoyMessageOptions } from './composables/useChoyMessage';
export {
  confirmChoyAction,
  confirmChoyChoice,
  resolveConfirmChoy,
  useConfirmChoyStore,
} from './composables/confirmChoyAction';
export type { ConfirmChoyChoice, ConfirmChoyOptions } from './composables/confirmChoyAction';
export { useDetachedField } from './composables/useDetachedField';
export type { UseDetachedFieldOptions } from './composables/useDetachedField';
export {
  closeAllDialogs,
  closeDialog,
  onDialogInterrupt,
  openDialog,
  useDialogStack,
} from './composables/dialogService';
export type {
  DialogEntry,
  DialogMode,
  DialogOpenOptions,
} from './composables/dialogService';
export {
  CHOY_FORM_DIALOG_EMBEDDED_CHROME,
  useChoyFormDialogShell,
} from './composables/useChoyFormDialogShell';
export type {
  ChoyFormDialogViewApi,
  UseChoyFormDialogShellOptions,
} from './composables/useChoyFormDialogShell';
export { choyListPickerChromeProps } from './composables/choyListPickerChrome';
export type {
  ChoyListPickerChromeOptions,
  ChoyListPickerChromeProps,
  ChoyListPickerSelectionMode,
} from './composables/choyListPickerChrome';
export { choyControlHeightPx } from './lib/choyControlHeight';
export {
  applyChoyThemePreference,
  nextChoyThemeMode,
  persistChoyThemePreference,
  readChoyThemePreference,
  resolveChoyThemePreference,
  CHOY_THEME_STORAGE_KEY,
} from './composables/applyChoyThemePreference';
export type {
  ApplyChoyThemePreferenceOptions,
  ChoyDensityPreference,
  ChoyThemeMode,
  ChoyThemePreference,
  ResolvedChoyThemePreference,
} from './composables/applyChoyThemePreference';
