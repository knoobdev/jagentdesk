import { z } from "zod";

// Leaf module: config.json readers (desktop, CLI, supervisor) import it without loading the
// WebSocket message schemas. `messages.ts` re-exports it.
export const TerminalProfileSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    command: z.string(),
    args: z.array(z.string()).optional(),
    icon: z.string().optional(),
  })
  .passthrough();

export type TerminalProfile = z.infer<typeof TerminalProfileSchema>;
