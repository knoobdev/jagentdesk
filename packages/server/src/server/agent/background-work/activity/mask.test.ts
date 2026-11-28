import { describe, expect, test } from "vitest";
import { COMMAND_MAX_CHARS, MASK, maskSecrets, shortCommand } from "./mask.js";

describe("maskSecrets", () => {
  test.each([
    ["deploy --token abc123", `deploy --token ${MASK}`],
    ["deploy --token=abc123 --verbose", `deploy --token=${MASK} --verbose`],
    ["cli --api-key sk_live_1 --region eu", `cli --api-key ${MASK} --region eu`],
    ["mysql --password=hunter2 -h db", `mysql --password=${MASK} -h db`],
    ["GITHUB_TOKEN=ghx npm publish", `GITHUB_TOKEN=${MASK} npm publish`],
    ["env AWS_SECRET_ACCESS_KEY='a b' aws s3 ls", `env AWS_SECRET_ACCESS_KEY=${MASK} aws s3 ls`],
    ["git clone https://bob:pa55@github.com/x/y", `git clone https://bob:${MASK}@github.com/x/y`],
    [
      'curl -H "Authorization: Bearer eyabc" https://x',
      `curl -H "Authorization: Bearer ${MASK}" https://x`,
    ],
    ["echo ghp_abcdefghijklmnopqrstuvwxyz0123", `echo ${MASK}`],
    ["OPENAI=sk-proj-abcdefghijklmnopqrstu run", `OPENAI=${MASK} run`],
  ])("%s", (command, expected) => {
    expect(maskSecrets(command)).toBe(expected);
  });

  test("leaves ordinary commands alone", () => {
    const command = "npm test -- --reporter=verbose --maxWorkers=2 > /tmp/t.log 2>&1";
    expect(maskSecrets(command)).toBe(command);
    expect(maskSecrets("node --test --test-concurrency=1 test/")).toBe(
      "node --test --test-concurrency=1 test/",
    );
  });
});

describe("shortCommand", () => {
  test("masks before cutting to 200 characters", () => {
    const long = `run --token abc ${"x".repeat(400)}`;
    const short = shortCommand(long);
    expect(short).toHaveLength(COMMAND_MAX_CHARS);
    expect(short.startsWith(`run --token ${MASK} `)).toBe(true);
    expect(short.endsWith("…")).toBe(true);
    expect(short).not.toContain("abc");
  });

  test("writes the home folder as ~", () => {
    expect(shortCommand("/Users/me/.nvm/bin/node /Users/me/p/test.js", "/Users/me")).toBe(
      "~/.nvm/bin/node ~/p/test.js",
    );
  });

  test("collapses whitespace and newlines", () => {
    expect(shortCommand("sh  -c\n'echo hi'")).toBe("sh -c 'echo hi'");
  });
});
