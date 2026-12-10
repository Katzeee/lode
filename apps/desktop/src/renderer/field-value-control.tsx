// Purpose: Renders the unified field value control shared by Outline horizontal tuples, Table cells, templates, and Search expressions.

import { useLayoutEffect, useRef } from "react";
import {
  addressKey,
  create,
  DEFAULT_FIELD_CONFIG,
  isProjected,
  sameAddress,
  toggleCheckboxField,
  type NodeAddress,
} from "@lode/core";
import { Box, Checkbox, Flex, Icon, IconButton, Outline, Tooltip } from "@cairn/ui";
import { ExternalLink, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { FieldDatePopover } from "./field-date-popover.tsx";
import {
  extractTupleHttpUrl,
  fieldPlaceholderText,
  isCheckboxTupleChecked,
  type FieldValueContext,
} from "./field-helpers.ts";
import { FieldOptionPicker } from "./field-option-picker.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey, type NodePath } from "./workspace-helpers.ts";

type FieldValueControlProps = Readonly<{
  tupleAddress: NodeAddress;
  tuplePath: NodePath;
  fieldDefinition: NodeAddress | undefined;
  context: FieldValueContext;
  closing: boolean;
  onFocusControl?: () => void;
}>;

export function FieldValueControl({
  tupleAddress,
  tuplePath,
  fieldDefinition,
  context,
  closing,
  onFocusControl,
}: FieldValueControlProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica } = pane;

  const tupleKey = addressKey(tupleAddress);
  const fieldDefKey = fieldDefinition === undefined ? "" : addressKey(fieldDefinition);
  const { config, valueNodes, checkboxLabel, checkboxChecked, openableUrl } = useWorkspaceRead(
    replica,
    () => {
      const nextConfig =
        fieldDefinition === undefined ? DEFAULT_FIELD_CONFIG : replica.readFieldConfig(fieldDefinition);
      const nextValues = replica.readOutline(tupleAddress).rows.map((row) => row.node);
      const isCheckbox = nextConfig.dataType === "checkbox" && context !== "search";
      return {
        config: nextConfig,
        valueNodes: nextValues,
        checkboxLabel: isCheckbox
          ? fieldDefinition === undefined
            ? t("field.typeCheckbox")
            : plainText(replica.readNodeHeader(fieldDefinition).name).trim() || t("field.typeCheckbox")
          : "",
        checkboxChecked: isCheckbox ? isCheckboxTupleChecked(replica, tupleAddress) : false,
        openableUrl:
          nextConfig.dataType === "url" && nextValues.length > 0
            ? extractTupleHttpUrl(replica, tupleAddress)
            : undefined,
      };
    },
    [tupleKey, fieldDefKey, context, t],
    (a, b) =>
      a.config.dataType === b.config.dataType &&
      a.config.cardinality === b.config.cardinality &&
      a.checkboxLabel === b.checkboxLabel &&
      a.checkboxChecked === b.checkboxChecked &&
      a.openableUrl === b.openableUrl &&
      a.valueNodes.length === b.valueNodes.length &&
      a.valueNodes.every((node, i) => sameAddress(node, b.valueNodes[i])),
  );
  const placeholder = fieldPlaceholderText(config, context, t);
  const hasValues = valueNodes.length > 0;
  const isCheckboxControl = config.dataType === "checkbox" && context !== "search";
  const checkboxRef = useRef<HTMLSpanElement>(null);
  const firstValueKey = valueNodes[0] === undefined ? undefined : stableAddressKey(replica, valueNodes[0]);
  const firstValuePathKey = firstValueKey === undefined ? undefined : pathKeyOf(extendPath(tuplePath, firstValueKey));

  // Register horizontal Checkbox in layout phase (matching LineEditor) so FocusController sees it before post-commit flush.
  useLayoutEffect(() => {
    if (!isCheckboxControl || firstValuePathKey === undefined) {
      return;
    }
    return pane.focusController.register(firstValuePathKey, firstValueKey, () => {
      checkboxRef.current?.focus();
    });
  }, [firstValueKey, firstValuePathKey, isCheckboxControl, pane.focusController]);

  const addEmptyValue = () => {
    const created = replica.execute(create, tupleAddress);
    if (created !== undefined) {
      const targetPath = pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, created)));
      pane.directFocus(created, 0, undefined, targetPath);
    }
  };

  // Matches the reference `d0 -> sdt`: Checkbox renders an interactive checkbox outside search expressions,
  // and falls back to the options picker (Yes / No / SET / NOT SET / DEFINED / NOT DEFINED) inside search queries.
  if (isCheckboxControl) {
    return (
      <Flex align="center">
        <Checkbox
          aria-label={checkboxLabel}
          checked={checkboxChecked}
          disabled={closing}
          onCheckedChange={() => void replica.execute(toggleCheckboxField, tupleAddress)}
          onFocus={onFocusControl}
          ref={checkboxRef}
          size="sm"
        />
      </Flex>
    );
  }

  const inlineValueList = (
    <Box flexGrow="1" minWidth="0">
      <NodeView
        defaultCollapseTopLevel={context === "table"}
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
      <Box onFocus={onFocusControl}>
        <FieldOptionPicker
          closing={closing}
          config={config}
          context={context}
          fieldDefinition={fieldDefinition}
          onAddEmptyValue={addEmptyValue}
          placeholder={placeholder}
          replica={replica}
          tupleAddress={tupleAddress}
          valueNodes={valueNodes}
        />
      </Box>
    );
    return hasValues ? (
      <Flex align="start" gap="1">
        {inlineValueList}
        {picker}
      </Flex>
    ) : (
      picker
    );
  }

  if (config.dataType === "date") {
    const datePopover = (
      <Box onFocus={onFocusControl}>
        <FieldDatePopover
          closing={closing}
          hasValues={hasValues}
          placeholder={placeholder}
          replica={replica}
          tupleAddress={tupleAddress}
        />
      </Box>
    );
    return hasValues ? (
      <Flex align="start" gap="1">
        {inlineValueList}
        {datePopover}
      </Flex>
    ) : (
      datePopover
    );
  }

  if (!hasValues) {
    return (
      <Box onFocus={onFocusControl}>
        <Outline.Root inset="inline">
          <Outline.Placeholder disabled={closing} label={placeholder} onActivate={addEmptyValue} />
        </Outline.Root>
      </Box>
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
            onFocus={onFocusControl}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={ExternalLink} size="xs" />
          </IconButton>
        </Tooltip>
      )}
      {canAddExtraValue && (
        <Tooltip content={t("field.addValue")}>
          <IconButton
            aria-label={t("field.addValue")}
            onClick={addEmptyValue}
            onFocus={onFocusControl}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={Plus} size="xs" />
          </IconButton>
        </Tooltip>
      )}
    </Flex>
  );
}
