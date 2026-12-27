// Purpose: Renders the independent read-only Node Debug Inspector dialog showing physical ownership, CRDT facts, hidden containers, and raw children without affecting page routing.

import { useMemo } from "react";
import { addressKey, type NodeAddress, type NodeId } from "@lode/core/client";
import {
  Badge,
  Button,
  Callout,
  Card,
  Chip,
  CodeBlock,
  Dialog,
  Flex,
  Heading,
  Icon,
  Separator,
  Text,
  toast,
} from "@cairn/ui";
import { AlertTriangle, ClipboardCopy } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { plainText } from "./workspace-helpers.ts";

type NodeInspectorDialogProps = Readonly<{
  replica: EditorWorkspace;
  node: NodeAddress | undefined;
  onSelectInspectNode: (node: NodeAddress) => void;
  onClose: () => void;
}>;

function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function NodeInspectorDialog({ replica, node, onSelectInspectNode, onClose }: NodeInspectorDialogProps) {
  const { t } = useI18n();
  const nodeKey = node === undefined ? "" : addressKey(node);
  const debugQuery = useMemo(
    () => (node === undefined ? undefined : ({ kind: "nodeDebug", node, accountId: LOCAL_VIEW_ACCOUNT } as const)),
    [nodeKey],
  );
  const data = useEditorQuery(replica, debugQuery);

  if (node === undefined || data === undefined) {
    return null;
  }

  const { snapshot, labels } = data;
  const labelFor = (id: NodeId): string => labels[id] ?? id;
  const titleKind =
    snapshot.kind === "tuple"
      ? t("debug.inspectTuple")
      : snapshot.isFieldDefinition
        ? t("debug.inspectField")
        : snapshot.isSupertag
          ? t("debug.inspectSupertag")
          : t("debug.inspectNode");
  const displayName = plainText(snapshot.nameRuns).trim() || t("nav.untitled");
  const containerEntries = Object.entries(snapshot.containers).filter(
    (entry): entry is [string, NodeId] => entry[1] !== undefined,
  );
  const facts: Record<string, unknown> = {
    storedId: snapshot.storedId,
    kind: snapshot.kind ?? "plain",
    present: snapshot.present,
    inTrash: snapshot.inTrash,
    isProjected: snapshot.isProjected,
    ...(snapshot.projectedAddress !== undefined ? { projectedAddress: snapshot.projectedAddress } : {}),
    ...(snapshot.tupleDefinitionId !== undefined ? { tupleDefinitionId: snapshot.tupleDefinitionId } : {}),
    ...(snapshot.tupleVertical ? { tupleVertical: true } : {}),
    ...(snapshot.description !== undefined ? { description: snapshot.description } : {}),
    ...(snapshot.journalDate !== undefined ? { journalDate: snapshot.journalDate } : {}),
    ...(snapshot.tags.length > 0 ? { tags: snapshot.tags } : {}),
    ...(snapshot.doneState.showCheckbox || snapshot.doneState.isDone ? { doneState: snapshot.doneState } : {}),
    ...(snapshot.doneMapping.checked.length > 0 || snapshot.doneMapping.unchecked.length > 0
      ? { doneMapping: snapshot.doneMapping }
      : {}),
    ...(snapshot.fieldConfig !== undefined ? { fieldConfig: snapshot.fieldConfig } : {}),
    ...(snapshot.sharedView !== undefined ? { sharedView: snapshot.sharedView } : {}),
    ...(snapshot.personalView !== undefined ? { personalView: snapshot.personalView } : {}),
    ...(snapshot.tableFieldDefaults.length > 0 ? { tableFieldDefaults: snapshot.tableFieldDefaults } : {}),
  };

  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <Dialog.Content align="start" size="lg">
        <Dialog.Title>{t("debug.inspectorTitle", titleKind, displayName)}</Dialog.Title>
        <Dialog.Body>
          <Flex direction="column" gap="3">
            <Callout.Root tone="warning">
              <Callout.Icon>
                <Icon glyph={AlertTriangle} size="sm" />
              </Callout.Icon>
              <Callout.Body>
                <Callout.Text>{t("debug.inspectorWarning")}</Callout.Text>
              </Callout.Body>
            </Callout.Root>

            <Flex align="center" gap="2" justify="between" wrap="wrap">
              <Flex align="center" gap="1" wrap="wrap">
                <Badge size="sm" tone="neutral">
                  {snapshot.storedId}
                </Badge>
                {snapshot.isProjected && (
                  <Badge size="sm" tone="info">
                    {t("debug.inspectorProjected")}
                  </Badge>
                )}
                <Badge size="sm" tone="neutral">
                  {t("debug.inspectorRefs", snapshot.referrerCount)}
                </Badge>
              </Flex>
              <Button
                onClick={() => {
                  void navigator.clipboard?.writeText(snapshot.storedId);
                  toast({ title: t("debug.copyNodeIdToast", snapshot.storedId) });
                }}
                size="sm"
                variant="secondary"
              >
                <Icon glyph={ClipboardCopy} size="xs" />
                {t("debug.copyNodeId")}
              </Button>
            </Flex>

            <Card size="sm" variant="muted">
              <Flex direction="column" gap="2">
                <Heading as="h3" size="label">
                  {t("debug.inspectorOwnership")}
                </Heading>
                <Flex align="center" gap="1" wrap="wrap">
                  {snapshot.physicalOwner !== undefined && (
                    <Chip inline onSelect={() => onSelectInspectNode(snapshot.physicalOwner!)}>
                      {t("debug.inspectorOwner", labelFor(snapshot.physicalOwner))}
                    </Chip>
                  )}
                  {snapshot.ancestors.map((ancestorId) => (
                    <Chip inline key={ancestorId} onSelect={() => onSelectInspectNode(ancestorId)}>
                      {labelFor(ancestorId)}
                    </Chip>
                  ))}
                  {snapshot.tupleDefinitionId !== undefined && (
                    <Chip inline onSelect={() => onSelectInspectNode(snapshot.tupleDefinitionId!)}>
                      {t("debug.inspectorDefinition", labelFor(snapshot.tupleDefinitionId))}
                    </Chip>
                  )}
                </Flex>
              </Flex>
            </Card>

            {containerEntries.length > 0 && (
              <Card size="sm" variant="muted">
                <Flex direction="column" gap="2">
                  <Heading as="h3" size="label">
                    {t("debug.inspectorContainers", containerEntries.length)}
                  </Heading>
                  <Flex align="center" gap="1" wrap="wrap">
                    {containerEntries.map(([role, containerId]) => (
                      <Chip inline key={role} onSelect={() => onSelectInspectNode(containerId)}>
                        {t("debug.inspectorContainerEntry", role, containerId)}
                      </Chip>
                    ))}
                  </Flex>
                </Flex>
              </Card>
            )}

            <Card size="sm" variant="muted">
              <Flex direction="column" gap="2">
                <Heading as="h3" size="label">
                  {t("debug.inspectorChildren", snapshot.children.length)}
                </Heading>
                {snapshot.children.length === 0 ? (
                  <Text size="caption" tone="muted">
                    {t("debug.inspectorNone")}
                  </Text>
                ) : (
                  <Flex align="center" gap="1" wrap="wrap">
                    {snapshot.children.map((child) => (
                      <Chip inline key={`${child.link}:${child.id}`} onSelect={() => onSelectInspectNode(child.id)}>
                        {`${child.link === "reference" ? "↗ " : ""}${labelFor(child.id)}${child.kind !== undefined ? ` (${child.kind})` : ""}`}
                      </Chip>
                    ))}
                  </Flex>
                )}
              </Flex>
            </Card>

            <Separator />
            <Card size="sm" variant="muted">
              <Flex direction="column" gap="2">
                <Heading as="h3" size="label">
                  {t("debug.inspectorFacts")}
                </Heading>
                <CodeBlock>{formatJson(facts)}</CodeBlock>
              </Flex>
            </Card>
          </Flex>
        </Dialog.Body>
      </Dialog.Content>
    </Dialog.Root>
  );
}
