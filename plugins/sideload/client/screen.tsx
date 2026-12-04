import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { PackagePlus } from "lucide-react-native";
import {
  PageHeader,
  useHostRuntimeClient,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { SideloadPane } from "./sideload-pane";

// The Sideload page (spec 26.9), its own Tools item since Sideload became a built-in of its own
// (ADR-0085). The description is the manifest's (spec 38 §4.1).
export function SideloadScreen({ serverId }: { serverId: string }) {
  const client = useHostRuntimeClient(serverId);
  return (
    <View style={styles.screen} testID="sideload-screen">
      <PageHeader
        icon={PackagePlus}
        title="Sideload"
        description="Sign and install iOS apps with your Apple ID, and install Android apps."
      />
      <SideloadPane client={client} serverId={serverId} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: { flex: 1, backgroundColor: theme.colors.surface0 },
}));
