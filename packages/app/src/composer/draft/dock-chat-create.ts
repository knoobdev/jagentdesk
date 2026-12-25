import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";

export interface DockChatCreateSteps {
  /** The dock's options without images; `cwd` is the project folder. */
  options: CreateAgentRequestOptions;
  /** Remembers the composer's provider and model for the next draft. */
  persistPreferences: () => Promise<void>;
  encodeImages: () => Promise<CreateAgentRequestOptions["images"]>;
  /** Creates the chat's own workspace in the project; null keeps the agent in the folder's. */
  createWorkspace: ((input: { cwd: string; title?: string }) => Promise<DockWorkspace>) | null;
  createAgent: (options: CreateAgentRequestOptions) => Promise<AgentSnapshotPayload>;
}

interface DockWorkspace {
  workspaceId: string;
  cwd: string;
}

/**
 * A dock chat's first send. Saving the composer's choices, encoding the images and creating the
 * workspace do not depend on each other, so they run together and `agent.create` goes out as soon
 * as the slowest is done (B15). A failed save of the choices does not stop the message.
 */
export async function runDockChatCreate(steps: DockChatCreateSteps): Promise<AgentSnapshotPayload> {
  const { options } = steps;
  const savePreferences = steps.persistPreferences().catch((error: unknown) => {
    console.warn("[DockDraftChat] Could not save the composer's choices", error);
  });
  const workspace = steps.createWorkspace
    ? steps.createWorkspace({
        cwd: options.cwd ?? "",
        ...(options.title ? { title: options.title } : {}),
      })
    : Promise.resolve(null);
  const [images, home] = await Promise.all([steps.encodeImages(), workspace, savePreferences]);
  const createOptions: CreateAgentRequestOptions = { ...options };
  if (images && images.length > 0) createOptions.images = images;
  if (home) {
    createOptions.workspaceId = home.workspaceId;
    createOptions.cwd = home.cwd;
  }
  return steps.createAgent(createOptions);
}
