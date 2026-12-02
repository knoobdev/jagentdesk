import { Container } from "lucide-react-native";
import {
  lazyBuiltin,
  type BuiltinClientHost,
  type SshDockerTarget,
} from "../../../packages/app/src/plugins/builtin/host-api";

const DockerSidebar = lazyBuiltin(() => import("./surfaces").then((m) => m.DockerSidebar));
const DockerScreen = lazyBuiltin<{ sshDocker?: SshDockerTarget; hostServerId?: string }>(() =>
  import("./surfaces").then((m) => m.DockerScreen),
);
export function register(app: BuiltinClientHost) {
  const destination = {
    id: "docker",
    title: "Docker",
    icon: Container,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/docker`,
    routeSegment: "docker",
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  app.leftPanel("docker", DockerSidebar);
  app.screen("docker", ({ serverId, sshDocker }) => (
    <DockerScreen hostServerId={serverId} sshDocker={sshDocker} />
  ));
}
