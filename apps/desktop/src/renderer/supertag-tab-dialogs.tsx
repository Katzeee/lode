// Purpose: Provides dialogs for adding Search, Note, and Reference tabs to a Supertag Homepage.

import { useEffect, useRef, useState } from "react";
import {
  addSupertagNoteTab,
  addSupertagReferenceTab,
  addSupertagSearchTab,
  isProjected,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type SearchClauseSpec,
  type Workspace,
} from "@lode/core";
import { Button, Dialog, Flex, Icon, List, SegmentedControl, Text, TextField } from "@cairn/ui";
import { FileText, Search as SearchIcon } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { plainText } from "./workspace-helpers.ts";

export type HomepageDialogMode = "search" | "note" | "reference" | undefined;

type SupertagTabDialogsProps = Readonly<{
  replica: Workspace;
  supertag: NodeAddress;
  supertagId: NodeId;
  existingTabIds: ReadonlySet<NodeId>;
  mode: HomepageDialogMode;
  onClose: () => void;
  onTabAdded: (tabId: NodeId) => void;
}>;

export function SupertagTabDialogs({
  replica,
  supertag,
  supertagId,
  existingTabIds,
  mode,
  onClose,
  onTabAdded,
}: SupertagTabDialogsProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [doneFilter, setDoneFilter] = useState<"all" | "open" | "completed">("all");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "search" || mode === "note") {
      setName("");
      setDoneFilter("all");
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [mode]);

  const submitSearch = () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    const clauses: readonly SearchClauseSpec[] =
      doneFilter === "all"
        ? [{ type: "supertag", tag: supertagId }]
        : [
            { type: "supertag", tag: supertagId },
            { type: "done", done: doneFilter === "completed" },
          ];
    const created = replica.execute(addSupertagSearchTab, supertag, {
      name: trimmed,
      clauses,
      viewType: "table",
    });
    onClose();
    if (created !== undefined) {
      onTabAdded(created);
    }
  };

  const submitNote = () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    const created = replica.execute(addSupertagNoteTab, supertag, trimmed);
    onClose();
    if (created !== undefined) {
      onTabAdded(created);
    }
  };

  const referenceCandidates: NodeId[] =
    mode === "reference"
      ? replica
          .readOutline(replica.system.home)
          .rows.filter(
            (row) =>
              !isProjected(row.node) &&
              row.kind !== "tuple" &&
              !sameAddress(row.node, supertag) &&
              !existingTabIds.has(row.node),
          )
          .map((row) => row.node as NodeId)
      : [];

  return (
    <>
      <Dialog.Root
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
        open={mode === "search"}
      >
        <Dialog.Content size="sm">
          <Dialog.Title>{t("homepage.newSearchTitle")}</Dialog.Title>
          <Dialog.Body>
            <Flex direction="column" gap="3">
              <TextField.Root
                aria-label={t("homepage.newSearchTitle")}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (!event.nativeEvent.isComposing && event.key === "Enter") {
                    event.preventDefault();
                    submitSearch();
                  }
                }}
                placeholder={t("homepage.newSearchPlaceholder")}
                ref={inputRef}
                value={name}
              >
                <TextField.Slot>
                  <Icon glyph={SearchIcon} size="sm" />
                </TextField.Slot>
              </TextField.Root>
              <Flex align="center" justify="between">
                <Text size="label" tone="muted">
                  {t("homepage.newSearchDoneFilter")}
                </Text>
                <SegmentedControl.Root
                  aria-label={t("homepage.newSearchDoneFilter")}
                  onValueChange={(value) => {
                    if (value === "all" || value === "open" || value === "completed") {
                      setDoneFilter(value);
                    }
                  }}
                  size="sm"
                  value={doneFilter}
                >
                  <SegmentedControl.Item value="all">{t("view.filterDoneAll")}</SegmentedControl.Item>
                  <SegmentedControl.Item value="open">{t("view.filterDoneOpen")}</SegmentedControl.Item>
                  <SegmentedControl.Item value="completed">{t("view.filterDoneCompleted")}</SegmentedControl.Item>
                </SegmentedControl.Root>
              </Flex>
            </Flex>
          </Dialog.Body>
          <Dialog.Actions>
            <Button onClick={onClose} size="sm" variant="secondary">
              {t("schema.cancel")}
            </Button>
            <Button disabled={name.trim() === ""} onClick={submitSearch} size="sm">
              {t("schema.create")}
            </Button>
          </Dialog.Actions>
        </Dialog.Content>
      </Dialog.Root>

      <Dialog.Root
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
        open={mode === "note"}
      >
        <Dialog.Content size="sm">
          <Dialog.Title>{t("homepage.newNoteTitle")}</Dialog.Title>
          <Dialog.Body>
            <TextField.Root
              aria-label={t("homepage.newNoteTitle")}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (!event.nativeEvent.isComposing && event.key === "Enter") {
                  event.preventDefault();
                  submitNote();
                }
              }}
              placeholder={t("homepage.newNotePlaceholder")}
              ref={inputRef}
              value={name}
            >
              <TextField.Slot>
                <Icon glyph={FileText} size="sm" />
              </TextField.Slot>
            </TextField.Root>
          </Dialog.Body>
          <Dialog.Actions>
            <Button onClick={onClose} size="sm" variant="secondary">
              {t("schema.cancel")}
            </Button>
            <Button disabled={name.trim() === ""} onClick={submitNote} size="sm">
              {t("schema.create")}
            </Button>
          </Dialog.Actions>
        </Dialog.Content>
      </Dialog.Root>

      <Dialog.Root
        onOpenChange={(open) => {
          if (!open) {
            onClose();
          }
        }}
        open={mode === "reference"}
      >
        <Dialog.Content size="sm">
          <Dialog.Title>{t("homepage.addRefTitle")}</Dialog.Title>
          <Dialog.Body>
            {referenceCandidates.length === 0 ? (
              <Text size="label" tone="muted">
                {t("homepage.addRefEmpty")}
              </Text>
            ) : (
              <List.Root label={t("homepage.addRefTitle")}>
                {referenceCandidates.map((nodeId) => {
                  const label = plainText(replica.readNodeHeader(nodeId).name).trim() || t("nav.untitled");
                  return (
                    <List.Item
                      icon={FileText}
                      key={nodeId}
                      onClick={() => {
                        if (replica.execute(addSupertagReferenceTab, supertag, nodeId)) {
                          onClose();
                          onTabAdded(nodeId);
                        }
                      }}
                    >
                      {label}
                    </List.Item>
                  );
                })}
              </List.Root>
            )}
          </Dialog.Body>
          <Dialog.Actions>
            <Button onClick={onClose} size="sm" variant="secondary">
              {t("schema.cancel")}
            </Button>
          </Dialog.Actions>
        </Dialog.Content>
      </Dialog.Root>
    </>
  );
}
