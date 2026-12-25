import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SshClientLease } from "../ssh-client-lease.js";
import { SftpChannelPool } from "./channel-pool.js";

describe("SftpChannelPool", () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown) => unhandled.push(reason);

  beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", record);
  });

  afterEach(() => {
    process.off("unhandledRejection", record);
  });

  it("disposes while a connection is still opening without a stray rejection when it fails", async () => {
    let failConnect!: (error: Error) => void;
    const pool = new SftpChannelPool(
      () =>
        new Promise<SshClientLease>((_resolve, reject) => {
          failConnect = reject;
        }),
    );
    const opening = pool.open("srv1");
    // Daemon shutdown lands while the SSH connection is still being made.
    pool.dispose();
    failConnect(new Error("connection refused"));

    await expect(opening).rejects.toThrow("connection refused");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toEqual([]);
  });
});
