// Purpose: Provides dialogs for adding Search, Note, and Reference tabs to a Supertag Homepage.

import { useEffect, useMemo, useRef, useState } from "react";
import { addressKey, isProjected, sameAddress, type NodeAddress, type NodeId } from "@lode/core/client";
import { Button, Dialog, Icon, List, Text, TextField } from "@cairn/ui";
import { FileText, Search as SearchIcon } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { plainText } from "./workspace-helpers.ts";

export type HomepageDialogMode = "search" | "note" | "reference" | undefined;

type SupertagTabDialogsProps = Readonly<{
  replica: EditorWorkspace;
  supertag: NodeAddress;
  existingTabIds: ReadonlySet<NodeId>;
  mode: HomepageDialogMode;
  onClose: () => void;
  onTabAdded: (tabId: NodeId, tabKey: string) => void;
}>;

export function SupertagTabDialogs({
  replica,
  supertag,
  existingTabIds,
  mode,
  onClose,
  onTabAdded,
}: SupertagTabDialogsProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "search" || mode === "note") {
      setName("");
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [mode]);

  const homeQuery = useMemo(
    () => (mode === "reference" ? ({ kind: "outline", node: replica.system.home } as const) : undefined),
    [mode, replica.system.home],
  );
  const homeData = useEditorQuery(replica, homeQuery);

  const submitSearch = () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    onClose();
    void replica
      .dispatch({ kind: "addSupertagSearchTab", supertag, options: { name: trimmed, viewType: "table" } })
      .then((created) => {
        if (created !== undefined) {
          onTabAdded(created.node, created.key);
        }
      });
  };

  const submitNote = () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    onClose();
    void replica.dispatch({ kind: "addSupertagNoteTab", supertag, name: trimmed }).then((created) => {
      if (created !== undefined) {
        onTabAdded(created.node, created.key);
      }
    });
  };

  const referenceCandidates =
    mode === "reference" && homeData !== undefined
      ? homeData.outline.rows
          .filter(
            (row): row is typeof row & { node: NodeId } =>
              !isProjected(row.node) &&
              row.kind !== "tuple" &&
              !sameAddress(row.node, supertag) &&
              !existingTabIds.has(row.node),
          )
          .map((row) => ({
            nodeId: row.node,
            key: homeData.stableIds[addressKey(row.node)] ?? row.node,
            label: plainText(row.name).trim() || t("nav.untitled"),
          }))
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
                {referenceCandidates.map(({ nodeId, key, label }) => (
                  <List.Item
                    icon={FileText}
                    key={nodeId}
                    onClick={() => {
                      void replica
                        .dispatch({ kind: "addSupertagReferenceTab", supertag, target: nodeId })
                        .then((added) => {
                          if (added) {
                            onClose();
                            onTabAdded(nodeId, key);
                          }
                        });
                    }}
                  >
                    {label}
                  </List.Item>
                ))}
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
