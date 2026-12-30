// Purpose: Renders the unified field value control shared by Outline horizontal tuples, Table cells, templates, and Search expressions, registering non-text controls as Pane navigation sites.

import { useMemo, useRef } from "react";
import { addressKey, DEFAULT_FIELD_CONFIG, isProjected, sameAddress, type NodeAddress } from "@lode/core/client";
import { Box, Checkbox, Flex, Icon, IconButton, Outline, Tooltip } from "@cairn/ui";
import { ExternalLink, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { FieldDatePopover } from "./field-date-popover.tsx";
import {
  extractTupleDateIso,
  extractTupleHttpUrl,
  fieldPlaceholderText,
  isCheckboxTupleChecked,
  type FieldValueContext,
} from "./field-helpers.ts";
import { FieldOptionPicker } from "./field-option-picker.tsx";
import { FieldTimezonePicker } from "./field-timezone-picker.tsx";
import { usePaneViewParent } from "./focus-scope.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { isSideSlot, paneSlotSiteKey } from "./pane-navigation.ts";
import { PaneSideSlotHost } from "./pane-site-host.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { extendPath, pathKeyOf, type NodePath } from "./workspace-helpers.ts";

type FieldValueControlProps = Readonly<{
  tupleAddress: NodeAddress;
  tuplePath: NodePath;
  fieldDefinition: NodeAddress | undefined;
  context: FieldValueContext;
  closing: boolean;
}>;

export function FieldValueControl({
  tupleAddress,
  tuplePath,
  fieldDefinition,
  context,
  closing,
}: FieldValueControlProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const parentInfo = usePaneViewParent();
  const { replica } = pane;

  const tupleKey = addressKey(tupleAddress);
  const fieldDefKey = fieldDefinition === undefined ? "" : addressKey(fieldDefinition);
  const fieldQuery = useMemo(
    () =>
      ({
        kind: "fieldValue",
        tupleAddress,
        ...(fieldDefinition !== undefined ? { fieldDefinition } : {}),
      }) as const,
    [tupleKey, fieldDefKey],
  );
  const data = useEditorQuery(replica, fieldQuery);
  const config = data?.config ?? DEFAULT_FIELD_CONFIG;
  const valueNodes = data?.outline.rows.map((row) => row.node) ?? [];
  const isCheckboxControl = config.dataType === "checkbox" && context !== "search";
  const checkboxLabel = isCheckboxControl ? data?.fieldDefinitionName || t("field.typeCheckbox") : "";
  const checkboxChecked = isCheckboxControl ? isCheckboxTupleChecked(data?.outline, replica.system) : false;
  const openableUrl =
    config.dataType === "url" && valueNodes.length > 0 ? extractTupleHttpUrl(data?.outline) : undefined;
  const currentDateIso = config.dataType === "date" ? extractTupleDateIso(data?.outline) : "";
  const firstValueNode = valueNodes[0];

  const placeholder = fieldPlaceholderText(config, context, t);
  const hasValues = valueNodes.length > 0;
  const hasValuesRef = useRef(hasValues);
  hasValuesRef.current = hasValues;

  const restoreTriggerFocusIfDropped = () => {
    const slot = parentInfo !== undefined && isSideSlot(parentInfo.slot) ? parentInfo.slot : undefined;
    if (parentInfo === undefined || slot === undefined) {
      return;
    }
    const hostRowPathKey = parentInfo.hostRowPathKey;
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement === null) {
        const targetSlot = hasValuesRef.current ? (`${slot}:trigger` as const) : slot;
        pane.focusPath(paneSlotSiteKey(hostRowPathKey, targetSlot), 0);
      }
    });
  };

  const addEmptyValue = () => {
    void replica.dispatch({ kind: "create", parent: tupleAddress }).then((created) => {
      if (created !== undefined) {
        const targetPath = pathKeyOf(extendPath(tuplePath, created.key));
        pane.directFocus(created.node, 0, undefined, targetPath);
      }
    });
  };

  const isTimezoneControl =
    sameAddress(tupleAddress, replica.system.settingsTimezoneTuple) &&
    fieldDefinition !== undefined &&
    sameAddress(fieldDefinition, replica.system.timezoneField) &&
    context !== "search";
  if (isTimezoneControl) {
    return (
      <PaneSideSlotHost closing={closing} kind="picker">
        <FieldTimezonePicker
          closing={closing}
          onClose={restoreTriggerFocusIfDropped}
          outline={data?.outline}
          replica={replica}
        />
      </PaneSideSlotHost>
    );
  }

  // Matches the reference `d0 -> sdt`: Checkbox renders an interactive checkbox outside search expressions,
  // and falls back to the options picker (Yes / No / SET / NOT SET / DEFINED / NOT DEFINED) inside search queries.
  if (isCheckboxControl) {
    return (
      <PaneSideSlotHost closing={closing} kind="checkbox">
        <Flex align="center">
          <Checkbox
            aria-label={checkboxLabel}
            checked={checkboxChecked}
            disabled={closing}
            onCheckedChange={() => void replica.dispatch({ kind: "toggleCheckboxField", tupleAddress })}
            size="sm"
          />
        </Flex>
      </PaneSideSlotHost>
    );
  }

  const inlineValueList = (
    <Box flexGrow="1" minWidth="0">
      <NodeView
        forceViewType="outline"
        inFieldValue
        inSearchExpression={context === "search"}
        inTableCell={context === "table"}
        inset="inline"
        node={tupleAddress}
        nodePath={tuplePath}
        showPlaceholder={false}
      />
    </Box>
  );

  const isOptionsPicker =
    config.dataType === "options" ||
    config.dataType === "instance" ||
    (config.dataType === "checkbox" && context === "search");

  if (isOptionsPicker) {
    const picker = (
      <FieldOptionPicker
        closing={closing}
        config={config}
        context={context}
        fieldDefinition={fieldDefinition}
        onAddEmptyValue={addEmptyValue}
        onClose={restoreTriggerFocusIfDropped}
        placeholder={placeholder}
        replica={replica}
        tupleAddress={tupleAddress}
        valueNodes={valueNodes}
      />
    );
    return hasValues ? (
      <Flex align="start" gap="1">
        {inlineValueList}
        <PaneSideSlotHost closing={closing} kind="picker" subSlot="trigger">
          {picker}
        </PaneSideSlotHost>
      </Flex>
    ) : (
      <PaneSideSlotHost closing={closing} kind="picker">
        {picker}
      </PaneSideSlotHost>
    );
  }

  if (config.dataType === "date") {
    const datePopover = (
      <FieldDatePopover
        closing={closing}
        currentIso={currentDateIso}
        firstValueNode={firstValueNode}
        hasValues={hasValues}
        onClose={restoreTriggerFocusIfDropped}
        placeholder={placeholder}
        replica={replica}
        tupleAddress={tupleAddress}
      />
    );
    return hasValues ? (
      <Flex align="start" gap="1">
        {inlineValueList}
        <PaneSideSlotHost closing={closing} kind="date" subSlot="trigger">
          {datePopover}
        </PaneSideSlotHost>
      </Flex>
    ) : (
      <PaneSideSlotHost closing={closing} kind="date">
        {datePopover}
      </PaneSideSlotHost>
    );
  }

  if (!hasValues) {
    return (
      <PaneSideSlotHost closing={closing} kind="placeholder" onEnterInsert={addEmptyValue}>
        <Outline.Root inset="inline">
          <Outline.Placeholder disabled={closing} label={placeholder} onActivate={addEmptyValue} />
        </Outline.Root>
      </PaneSideSlotHost>
    );
  }

  const canAddExtraValue =
    config.cardinality === "list" && context !== "search" && !closing && !isProjected(tupleAddress);

  return (
    <Flex align="start" gap="1">
      {inlineValueList}
      {openableUrl !== undefined && (
        <Tooltip content={t("field.openUrl")}>
          <IconButton
            aria-label={t("field.openUrl")}
            onClick={() => void window.open(openableUrl, "_blank", "noopener,noreferrer")}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={ExternalLink} size="xs" />
          </IconButton>
        </Tooltip>
      )}
      {canAddExtraValue && (
        <Tooltip content={t("field.addValue")}>
          <IconButton aria-label={t("field.addValue")} onClick={addEmptyValue} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
          </IconButton>
        </Tooltip>
      )}
    </Flex>
  );
}
