import { PenTool } from "lucide-react-native";
import {
  lazyBuiltin,
  type BuiltinClientHost,
} from "../../../packages/app/src/plugins/builtin/host-api";

const FigcraftPanel = lazyBuiltin(() => import("./surfaces").then((m) => m.FigcraftPanel));
const FigcraftScreen = lazyBuiltin(() => import("./surfaces").then((m) => m.FigcraftScreen));
const FigcraftSettingsSection = lazyBuiltin(() =>
  import("./surfaces").then((m) => m.FigcraftSettingsSection),
);

// FigCraft built-in client (spec 48, ADR-0086): the Tools screen with its own left column, the
// embedded editor (web and Electron), the agent chat, and Settings → Plugins → FigCraft. Nothing
// of FigCraft loads until the screen opens; the web build loads only with the editor.
export function register(app: BuiltinClientHost) {
  app.settingsSection("figcraft", FigcraftSettingsSection);
  const destination = {
    id: "figcraft",
    title: "FigCraft",
    icon: PenTool,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/figcraft`,
    routeSegment: "figcraft",
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  app.leftPanel("figcraft", FigcraftPanel);
  app.screen("figcraft", FigcraftScreen);
}
