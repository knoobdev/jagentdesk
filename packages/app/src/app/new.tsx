import { useLocalSearchParams } from "expo-router";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { BuiltinHostMounts } from "@/plugins/builtin/surfaces";
import { NewWorkspaceScreen } from "@/screens/new-workspace-screen";

export default function NewWorkspaceRoute() {
  const params = useLocalSearchParams<{
    serverId?: string;
    dir?: string;
    name?: string;
    projectId?: string;
    draftId?: string;
    orc?: string;
  }>();
  const serverId = typeof params.serverId === "string" ? params.serverId : "";
  const sourceDirectory = typeof params.dir === "string" ? params.dir : undefined;
  const displayName = typeof params.name === "string" ? params.name : undefined;
  const projectId = typeof params.projectId === "string" ? params.projectId : undefined;
  const draftId = typeof params.draftId === "string" ? params.draftId : undefined;
  const startWithOrchestration = params.orc === "1" || params.orc === "true";
  const screenKey = JSON.stringify([
    serverId,
    sourceDirectory ?? null,
    displayName ?? null,
    projectId ?? null,
    draftId ?? null,
    startWithOrchestration,
  ]);

  return (
    <HostRouteBootstrapBoundary>
      {/* /new renders the composer outside /h/[serverId], so it must mount the
        * built-in host mounts itself: without them the skills picker's daemon
        * sync never binds and shows "Loading skills…" forever. */}
      {serverId ? <BuiltinHostMounts serverId={serverId} /> : null}
      <NewWorkspaceScreen
        key={screenKey}
        serverId={serverId}
        sourceDirectory={sourceDirectory}
        displayName={displayName}
        projectId={projectId}
        draftId={draftId}
        startWithOrchestration={startWithOrchestration}
      />
    </HostRouteBootstrapBoundary>
  );
}
