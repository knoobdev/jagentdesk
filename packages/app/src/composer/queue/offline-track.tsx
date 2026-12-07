import { useCallback, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Clock, Paperclip, Pencil, X } from "lucide-react-native";
import { mutedIconColorMapping } from "@/components/ui/icon-button-chrome";
import { paneContentToolbarIconSize, ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { useIsCompactFormFactor } from "@/constants/layout";
import { COMPOSER_PADDING_HORIZONTAL } from "@/composer/input/toolbar-rails";
import { ICON_SIZE } from "@/styles/theme";
import { type OfflineQueuedMessage, offlineOutbox } from "./offline-outbox";

const ThemedClock = withUnistyles(Clock);
const ThemedPaperclip = withUnistyles(Paperclip);
const ThemedPencil = withUnistyles(Pencil);
const ThemedX = withUnistyles(X);

/**
 * The messages this device holds for the agent until its host is back, drawn like the host's own
 * queue rows. Edit puts one back in the composer; cancel drops it. A row that is being handed to
 * the host takes neither.
 */
export function ComposerOfflineQueueTrack({
  serverId,
  agentId,
  onRestore,
}: {
  serverId: string;
  agentId: string;
  onRestore: (message: OfflineQueuedMessage) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const messages = offlineOutbox.useQueue(serverId, agentId);
  const handleEdit = useCallback(
    (messageId: string) => {
      const message = offlineOutbox.take(serverId, agentId, messageId);
      if (message) onRestore(message);
    },
    [agentId, onRestore, serverId],
  );
  const handleCancel = useCallback(
    (messageId: string) => {
      offlineOutbox.take(serverId, agentId, messageId);
    },
    [agentId, serverId],
  );
  if (messages.length === 0) return null;
  return (
    <View
      style={styles.rows}
      role="list"
      aria-label={t("composer.queue.title")}
      testID="composer-offline-queue"
    >
      {messages.map((message) => (
        <OfflineQueueRow
          key={message.id}
          message={message}
          onEdit={handleEdit}
          onCancel={handleCancel}
        />
      ))}
    </View>
  );
}

function OfflineQueueRow({
  message,
  onEdit,
  onCancel,
}: {
  message: OfflineQueuedMessage;
  onEdit: (messageId: string) => void;
  onCancel: (messageId: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const iconSize = paneContentToolbarIconSize(isCompact);
  const handleEdit = useCallback(() => onEdit(message.id), [message.id, onEdit]);
  const handleCancel = useCallback(() => onCancel(message.id), [message.id, onCancel]);
  const preview = message.text.replace(/\s+/g, " ").trim();
  return (
    <View style={styles.row} role="listitem" testID="composer-offline-queue-row">
      <View style={styles.body}>
        <View style={styles.meta}>
          <View style={styles.lineIcon}>
            <ThemedClock size={ICON_SIZE.xs} uniProps={mutedIconColorMapping} />
          </View>
          <Text style={styles.metaText} numberOfLines={1}>
            {t("composer.queue.waitingForHost")}
          </Text>
        </View>
        {message.lastError ? (
          <Text style={styles.errorText} numberOfLines={2} testID="composer-offline-queue-error">
            {t("composer.queue.sendFailed", { error: message.lastError })}
          </Text>
        ) : null}
        {preview ? (
          <Text style={styles.preview} numberOfLines={2} ellipsizeMode="tail">
            {preview}
          </Text>
        ) : null}
        {message.attachments.length > 0 ? (
          <View style={styles.meta}>
            <View style={styles.lineIcon}>
              <ThemedPaperclip size={ICON_SIZE.xs} uniProps={mutedIconColorMapping} />
            </View>
            <Text style={styles.metaText}>
              {t("composer.queue.attachmentCount", { count: message.attachments.length })}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.actions}>
        <ToolbarButton
          label={t("composer.queue.edit")}
          tooltipSide="top"
          compact={isCompact}
          disabled={message.sending}
          onPress={handleEdit}
        >
          <ThemedPencil size={iconSize} uniProps={mutedIconColorMapping} />
        </ToolbarButton>
        <ToolbarButton
          label={t("composer.queue.cancel")}
          tooltipSide="top"
          compact={isCompact}
          disabled={message.sending}
          onPress={handleCancel}
        >
          <ThemedX size={iconSize} uniProps={mutedIconColorMapping} />
        </ToolbarButton>
      </View>
    </View>
  );
}

// Same rail and surface as the host queue's rows (`./track.tsx`), so a message reads the same
// before and after the host takes it.
const styles = StyleSheet.create((theme) => ({
  rows: {
    gap: theme.spacing[2],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: COMPOSER_PADDING_HORIZONTAL,
    paddingRight: theme.spacing[2],
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  meta: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  lineIcon: {
    flexShrink: 0,
  },
  metaText: {
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  errorText: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
  },
  preview: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
}));
