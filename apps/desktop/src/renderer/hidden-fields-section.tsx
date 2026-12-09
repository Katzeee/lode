// Purpose: Renders the collapsible "N hidden field(s)" strip below a node's visible fields with click-to-reveal.

import { useState } from "react";
import { Box, Button, Chip, Flex, Icon } from "@cairn/ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { plainText, type TreeRow } from "./workspace-helpers.ts";

type HiddenFieldsSectionProps = Readonly<{
  hiddenRows: readonly TreeRow[];
  closing: boolean;
  onReveal: (rowKey: string) => void;
}>;

export function HiddenFieldsSection({ hiddenRows, closing, onReveal }: HiddenFieldsSectionProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  if (hiddenRows.length === 0) {
    return null;
  }

  return (
    <Box py="1">
      <Flex direction="column" gap="1">
        <Box>
          <Button
            aria-expanded={expanded}
            disabled={closing}
            onClick={() => setExpanded((open) => !open)}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={expanded ? ChevronDown : ChevronRight} size="xs" />
            {t("field.hiddenCount", hiddenRows.length)}
          </Button>
        </Box>
        {expanded && (
          <Flex align="center" gap="1" wrap="wrap">
            {hiddenRows.map((row) => {
              const label = plainText(row.line.name).trim() || t("nav.untitled");
              return (
                <Chip disabled={closing} inline key={row.pathKey} onSelect={() => onReveal(row.key)}>
                  {label}
                </Chip>
              );
            })}
          </Flex>
        )}
      </Flex>
    </Box>
  );
}
