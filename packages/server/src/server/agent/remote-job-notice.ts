/**
 * When a long remote job ends, the agent that started it is told, on any provider. A job started
 * with `remote_run` on a device or an SSH machine keeps running while the host sleeps or is
 * offline; before this the agent only learned the outcome if it asked again with
 * `remote_job_output`. Jobs shorter than a minute are left out: the agent is normally still
 * waiting for those in the same turn (`JAGENTDESK_REMOTE_JOB_NOTICE_MIN_MS`, "0" = every job,
 * "off" = never).
 */

export interface RemoteJobLike {
  id: string;
  agentId: string | null;
  status: string;
  exitCode: number | null;
  command: string;
  createdAtMs: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
}

const ENDED = new Set(["succeeded", "failed", "stopped", "timed_out", "lost"]);

export function remoteJobNoticeMinMs(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.JAGENTDESK_REMOTE_JOB_NOTICE_MIN_MS;
  if (raw === "off") return null;
  const value = raw === undefined ? 60_000 : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 60_000;
}

export class RemoteJobNotices {
  private readonly told = new Set<string>();

  /** The notice for the agent when this update is the job's end; null otherwise. Once per job. */
  noticeFor(
    job: RemoteJobLike,
    nowMs = Date.now(),
    minMs = remoteJobNoticeMinMs(),
  ): { agentId: string; text: string } | null {
    if (minMs === null || !job.agentId || !ENDED.has(job.status) || this.told.has(job.id)) return null;
    const ranMs = (job.finishedAtMs ?? nowMs) - (job.startedAtMs ?? job.createdAtMs);
    if (ranMs < minMs) return null;
    this.told.add(job.id);
    if (this.told.size > 2000) this.told.delete(this.told.values().next().value!);
    const minutes = Math.max(1, Math.round(ranMs / 60_000));
    const how =
      job.status === "succeeded"
        ? "finished successfully"
        : `ended with status "${job.status}"${job.exitCode === null ? "" : ` (exit code ${job.exitCode})`}`;
    return {
      agentId: job.agentId,
      text:
        `Remote job ${job.id} ${how} after about ${minutes} min.\n` +
        `Command: ${job.command.slice(0, 300)}\n` +
        `Read its output with remote_job_output (jobId "${job.id}") before deciding what to do next.`,
    };
  }
}
