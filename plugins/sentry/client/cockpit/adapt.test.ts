import { describe, expect, it } from "vitest";
import type {
  SentryEventDetail,
  SentryIssue,
  SentryRelease,
} from "@jagentdesk/protocol/sentry/rpc-schemas";
import * as adapt from "./adapt";

const PROJECT = { id: "2", slug: "web-js", name: "web-js", platform: "node" };

function wireIssue(patch: Partial<SentryIssue> = {}): SentryIssue {
  return {
    id: "8",
    shortId: "WEB-JS-4",
    title: "TypeError: Cannot read properties of undefined (reading 'amount')",
    culprit: "?(src:cart)",
    level: "error",
    status: "unresolved",
    substatus: "new",
    priority: "high",
    isUnhandled: false,
    isBookmarked: false,
    hasSeen: false,
    type: "error",
    issueCategory: "error",
    metadataType: "TypeError",
    metadataValue: "Cannot read properties of undefined (reading 'amount')",
    filename: "src/cart.js",
    function: null,
    project: PROJECT,
    count: 3,
    userCount: 3,
    firstSeen_ms: 1_000,
    lastSeen_ms: 2_000,
    assignedTo: null,
    numComments: 0,
    stats: [
      { t_ms: 0, v: 1 },
      { t_ms: 3_600_000, v: null },
    ],
    webUrl: "http://127.0.0.1:19000/organizations/jad-test/issues/8/",
    ...patch,
  };
}

describe("adapt.issue", () => {
  it("keeps Sentry's counts, maps stats to buckets and unknown statuses to defaults", () => {
    const issue = adapt.issue(wireIssue());
    expect(issue.count).toBe(3);
    expect(issue.userCount).toBe(3);
    expect(issue.stats).toEqual([
      [0, 1],
      [3_600_000, 0],
    ]);
    expect(issue.metadata).toEqual({
      type: "TypeError",
      value: "Cannot read properties of undefined (reading 'amount')",
      filename: "src/cart.js",
    });
    expect(issue.permalink).toContain("/issues/8/");
    const odd = adapt.issue(
      wireIssue({ level: "nonsense", substatus: "other", priority: "urgent", culprit: "" }),
    );
    expect(odd.level).toBe("unknown");
    expect(odd.substatus).toBeNull();
    expect(odd.priority).toBeNull();
    expect(odd.culprit).toBeNull();
  });
});

describe("adapt.release", () => {
  it("reads Sentry's default Sessions display: session adoption first", () => {
    const wire: SentryRelease = {
      version: "api-python@2.3.0",
      shortVersion: "api-python@2.3.0",
      dateCreated_ms: 5,
      dateReleased_ms: null,
      firstEvent_ms: null,
      lastEvent_ms: null,
      newGroups: 4,
      commitCount: 2,
      deployCount: 1,
      authors: [],
      lastDeploy: { environment: "production", dateFinished_ms: 6 },
      projects: [
        {
          id: "3",
          slug: "api-python",
          name: "api-python",
          platform: "python",
          newGroups: 4,
          adoption: null,
          sessionsAdoption: 100,
          crashFreeSessions: 100,
          crashFreeUsers: null,
          sessions: 9,
        },
      ],
      webUrl: "http://127.0.0.1:19000/organizations/jad-test/releases/api-python%402.3.0/",
    };
    const row = adapt.release(wire);
    expect(row.adoption).toBe(100);
    expect(row.projectHealth[0]).toMatchObject({
      slug: "api-python",
      adoption: 100,
      crashFreeSessions: 100,
      newGroups: 4,
    });
    expect(row.lastDeploy).toEqual({ environment: "production", finished_ms: 6 });
  });
});

describe("adapt.event", () => {
  it("drops empty contexts, splits the query string and keeps frame order", () => {
    const wire = {
      eventId: "d83fbd0d0000",
      issueId: "8",
      projectSlug: "web-js",
      title: "TypeError: x",
      message: "",
      culprit: null,
      type: "error",
      level: "error",
      platform: "node",
      dateCreated_ms: 10,
      dateReceived_ms: 11,
      release: "web-js@1.4.0",
      environment: "production",
      dist: null,
      tags: [{ key: "handled", value: "yes" }],
      user: { email: "cust1@shop.jad.test", ip_address: "127.0.0.1" },
      contexts: {
        os: { name: "macOS", version: "14.1", type: "os" },
        cloud_resource: { type: "cloud_resource" },
      },
      exceptions: [
        {
          type: "TypeError",
          value: "x",
          module: null,
          mechanism: "generic",
          handled: true,
          threadId: null,
          frames: [
            {
              filename: "send-node.mjs",
              absPath: null,
              module: null,
              function: null,
              lineNo: 43,
              colNo: 49,
              inApp: true,
              context: [[43, "run()"]],
              vars: {},
              package: null,
              platform: null,
            },
          ],
          framesOmitted: 0,
        },
      ],
      logentry: null,
      breadcrumbs: [],
      request: {
        url: "http://x/",
        method: "POST",
        query: "a=1&b=two+words",
        headers: {},
        data: null,
      },
      sdk: { name: "sentry.javascript.node", version: "11.20.0" },
      traceId: "7a6558c4",
      spanId: null,
      previousEventId: null,
      nextEventId: null,
      webUrl: "http://127.0.0.1:19000/organizations/jad-test/issues/8/events/d83fbd0d0000/",
    } as unknown as SentryEventDetail;
    const event = adapt.event(wire);
    expect(event.contexts.map((context) => context.key)).toEqual(["os"]);
    expect(event.contexts[0].entries).toEqual([
      ["name", "macOS"],
      ["version", "14.1"],
    ]);
    expect(event.user).toEqual({
      id: null,
      email: "cust1@shop.jad.test",
      username: null,
      ip: "127.0.0.1",
    });
    expect(event.request?.query).toEqual([
      ["a", "1"],
      ["b", "two words"],
    ]);
    expect(event.exceptions[0].mechanism).toEqual({ type: "generic", handled: true });
    expect(event.exceptions[0].frames[0].vars).toBeNull();
    expect(event.message).toBeNull();
  });
});
