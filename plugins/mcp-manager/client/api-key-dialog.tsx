import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { McpAuthField } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import {
  AdaptiveModalSheet,
  Button,
  Field,
  FormTextInput,
  useHostRuntimeClient,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorText, mcpHostStore, mcpRequest } from "./store";

// "Connect {{name}}" for a server that signs in with an API key or header (spec 46.4). Values go
// straight to the daemon's secret store; the app never reads them back, a stored field only shows
// that it is set. An untouched field is not sent, so Save does not clear it.

export function ApiKeyDialog({
  serverId,
  mcpId,
  name,
  agentId,
  fields,
  visible,
  onClose,
}: {
  serverId: string;
  mcpId: string;
  name: string;
  agentId?: string;
  fields: McpAuthField[];
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = fields.some(
    (field) => field.required && !field.set && !(values[field.name] ?? "").trim(),
  );
  const changed = Object.keys(values).length > 0;

  const save = useCallback(async () => {
    if (!client) return;
    setSaving(true);
    setError(null);
    try {
      const payload = await mcpRequest(client, "mcp_manager.connect.api_key.request", {
        id: mcpId,
        values,
        ...(agentId ? { agentId } : {}),
      });
      mcpHostStore(client).applyServer(payload.server);
      setValues({});
      onClose();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }, [agentId, client, mcpId, onClose, values]);
  const handleSave = useCallback(() => void save(), [save]);
  const setValue = useCallback(
    (fieldName: string, value: string) =>
      setValues((current) => ({ ...current, [fieldName]: value })),
    [],
  );

  const header = useMemo(
    () => ({ title: t("mcpManager.connect.apiKeyTitle", { name }) }),
    [name, t],
  );
  const footer = useMemo(
    () => (
      <View style={styles.footer}>
        <Button variant="ghost" size="sm" onPress={onClose}>
          {t("mcpManager.connect.cancel")}
        </Button>
        <Button
          variant="default"
          size="sm"
          onPress={handleSave}
          disabled={!client || saving || missing || !changed}
          testID="mcp-api-key-save"
        >
          {t("mcpManager.connect.save")}
        </Button>
      </View>
    ),
    [changed, client, handleSave, missing, onClose, saving, t],
  );
  if (!visible) return null;
  return (
    <AdaptiveModalSheet
      visible
      onClose={onClose}
      header={header}
      footer={footer}
      desktopMaxWidth={480}
      testID="mcp-api-key-dialog"
    >
      <View style={styles.body}>
        {fields.map((field, index) => (
          <ApiKeyField
            key={field.name}
            field={field}
            value={values[field.name] ?? ""}
            error={index === fields.length - 1 ? error : null}
            onChange={setValue}
          />
        ))}
      </View>
    </AdaptiveModalSheet>
  );
}

function ApiKeyField({
  field,
  value,
  error,
  onChange,
}: {
  field: McpAuthField;
  value: string;
  error: string | null;
  onChange: (name: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const handleChange = useCallback(
    (text: string) => onChange(field.name, text),
    [field.name, onChange],
  );
  return (
    <Field label={field.label} hint={field.description ?? undefined} error={error ?? undefined}>
      <FormTextInput
        value={value}
        webControlled
        onChangeText={handleChange}
        secureTextEntry={field.secret}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={field.set ? t("mcpManager.connect.savedValue") : field.name}
        testID={`mcp-api-key-field-${field.name}`}
      />
    </Field>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  body: { gap: theme.spacing[4] },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: theme.spacing[2] },
}));
