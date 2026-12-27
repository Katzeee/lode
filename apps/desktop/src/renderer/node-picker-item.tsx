// Purpose: Renders first-class Node picker items (bullet/hue, Supertag chips, field type metadata, optional path) inside SuggestionList, PickerPopover, and CommandPalette.

import type { ReactNode } from "react";
import { addressKey } from "@lode/core/client";
import { Chip, Flex, Icon, Text } from "@cairn/ui";
import { Check } from "lucide-react";
import { fieldDataTypeIcon } from "./field-helpers.ts";
import { NodeBullet } from "./node-line.tsx";
import type { NodePickerSuggestionItem } from "./node-picker-data.ts";
import { supertagHue, supertagHueByName } from "./supertag-hue.ts";

export {
  buildNodePickerItem,
  filterAndRankNodePickerItems,
  matchesNodePickerQuery,
  scoreNodePickerQuery,
  supertagPickerVisual,
  type BuildNodePickerOptions,
  type NodePickerSuggestionItem,
  type NodePickerTag,
  type NodePickerVisual,
} from "./node-picker-data.ts";

/** Renders a NodePickerSuggestionItem with full node semantics; falls back to standard label/icon for action rows. */
export function renderNodePickerItem(item: NodePickerSuggestionItem): ReactNode {
  const trailing = item.trailing ?? (item.selected ? <Icon glyph={Check} size="xs" /> : undefined);
  const visual = item.nodeVisual;
  if (visual === undefined) {
    return (
      <>
        {item.leading !== undefined && (
          <span aria-hidden className="cairn-SuggestionLeading">
            {item.leading}
          </span>
        )}
        <span className="cairn-SuggestionText">
          <span className="cairn-SuggestionLabel">{item.label}</span>
          {item.description !== undefined && <span className="cairn-SuggestionDescription">{item.description}</span>}
        </span>
        {trailing !== undefined && <span className="cairn-SuggestionTrailing">{trailing}</span>}
      </>
    );
  }

  if (visual.kind === "supertag") {
    const hue = visual.node === undefined ? supertagHueByName(visual.name) : supertagHue(visual.node, visual.name);
    return (
      <>
        <Flex align="center" flexGrow="1" gap="2" minWidth="0">
          <Chip hue={hue} inline prefix="#">
            {visual.name}
          </Chip>
        </Flex>
        {trailing !== undefined && <span className="cairn-SuggestionTrailing">{trailing}</span>}
      </>
    );
  }

  if (visual.kind === "field") {
    return (
      <>
        <span aria-hidden className="cairn-SuggestionLeading">
          <Icon glyph={fieldDataTypeIcon(visual.dataType)} size="xs" />
        </span>
        <span className="cairn-SuggestionText">
          <span className="cairn-SuggestionLabel">{visual.name}</span>
          {visual.meta !== undefined && <span className="cairn-SuggestionDescription">{visual.meta}</span>}
        </span>
        {trailing !== undefined && <span className="cairn-SuggestionTrailing">{trailing}</span>}
      </>
    );
  }

  return (
    <>
      <span aria-hidden className="cairn-SuggestionLeading">
        <NodeBullet header={visual.header} node={visual.node} />
      </span>
      <span className="cairn-SuggestionText">
        {visual.path !== undefined && <span className="cairn-SuggestionDescription">{visual.path}</span>}
        <Flex align="center" gap="1" minWidth="0" wrap="wrap">
          <Text size="label" tone={visual.untitled ? "subtle" : "default"}>
            {visual.name}
          </Text>
          {visual.tags.map((tag, index) => (
            <Chip
              hue={tag.id === undefined ? supertagHueByName(tag.name) : supertagHue(tag.id, tag.name)}
              inline
              key={tag.id === undefined ? `${tag.name}-${String(index)}` : addressKey(tag.id)}
              prefix="#"
            >
              {tag.name}
            </Chip>
          ))}
        </Flex>
        {visual.description !== undefined && <span className="cairn-SuggestionDescription">{visual.description}</span>}
      </span>
      {trailing !== undefined && <span className="cairn-SuggestionTrailing">{trailing}</span>}
    </>
  );
}
