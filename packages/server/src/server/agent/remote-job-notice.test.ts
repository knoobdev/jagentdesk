import { describe, expect, it } from "vitest";

import { RemoteJobNotices, remoteJobNoticeMinMs } from "./remote-job-notice.js";

const job = (over: Record<string, unknown> = {}) => ({
  id: "rjb_1",
  agentId: "agent-1",
  status: "succeeded",
  exitCode: 0,
  command: "npm test",
  createdAtMs: 0,
  startedAtMs: 1_000,
  finishedAtMs: 181_000,
  ...over,
});

describe("remote job notices", () => {
  it("tells the agent once when a long job ends", () => {
    const notices = new RemoteJobNotices();
    expect(notices.noticeFor(job({ status: "running", finishedAtMs: null }), 50_000, 60_000)).toBeNull();
    const notice = notices.noticeFor(job(), 0, 60_000);
    expect(notice?.agentId).toBe("agent-1");
    expect(notice?.text).toContain("Remote job rjb_1 finished successfully after about 3 min.");
    expect(notice?.text).toContain('remote_job_output (jobId "rjb_1")');
    expect(notices.noticeFor(job(), 0, 60_000)).toBeNull();
  });

  it("says how a job failed, and leaves out short jobs and jobs no agent started", () => {
    const notices = new RemoteJobNotices();
    expect(notices.noticeFor(job({ id: "a", status: "failed", exitCode: 2 }), 0, 60_000)?.text).toContain(
      'ended with status "failed" (exit code 2)',
    );
    expect(notices.noticeFor(job({ id: "b", finishedAtMs: 5_000 }), 0, 60_000)).toBeNull();
    expect(notices.noticeFor(job({ id: "c", agentId: null }), 0, 60_000)).toBeNull();
    expect(notices.noticeFor(job({ id: "d" }), 0, null)).toBeNull();
  });

  it("reads the threshold from the environment", () => {
    expect(remoteJobNoticeMinMs({})).toBe(60_000);
    expect(remoteJobNoticeMinMs({ JAGENTDESK_REMOTE_JOB_NOTICE_MIN_MS: "0" })).toBe(0);
    expect(remoteJobNoticeMinMs({ JAGENTDESK_REMOTE_JOB_NOTICE_MIN_MS: "off" })).toBeNull();
  });
});
