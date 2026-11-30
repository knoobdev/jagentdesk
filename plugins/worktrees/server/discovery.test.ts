import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverChildRepos } from "./discovery.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function tempRoot(): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "jad-wt-discovery-")));
  roots.push(root);
  return root;
}

/** A folder with a `.git` directory is all discovery looks at; no git needed. */
async function repo(at: string): Promise<string> {
  await mkdir(path.join(at, ".git"), { recursive: true });
  return at;
}

describe("discoverChildRepos", () => {
  it("finds repositories up to three levels down and not inside one another", async () => {
    const root = await tempRoot();
    const a = await repo(path.join(root, "repoA"));
    const b = await repo(path.join(root, "group", "repoB"));
    const c = await repo(path.join(root, "x", "y", "repoC"));
    await repo(path.join(root, "x", "y", "z", "tooDeep"));
    await repo(path.join(a, "packages", "nested"));
    expect(await discoverChildRepos(root)).toEqual({
      repoRoots: [a, b, c].sort(),
      truncated: false,
    });
  });

  it("skips node_modules, .git and hidden folders but searches .wt and .worktrees", async () => {
    const root = await tempRoot();
    await repo(path.join(root, "node_modules", "pkg"));
    await repo(path.join(root, ".cache", "clone"));
    const inWt = await repo(path.join(root, ".wt", "standalone"));
    const inWorktrees = await repo(path.join(root, ".worktrees", "other"));
    // A linked worktree has a `.git` file; its main repository lists it.
    await mkdir(path.join(root, ".wt", "repoA-x"), { recursive: true });
    await writeFile(path.join(root, ".wt", "repoA-x", ".git"), "gitdir: /elsewhere\n");
    expect((await discoverChildRepos(root)).repoRoots).toEqual([inWt, inWorktrees].sort());
  });

  it("does not follow symlinks", async () => {
    const root = await tempRoot();
    const outside = await tempRoot();
    await repo(path.join(outside, "linked"));
    await symlink(outside, path.join(root, "link"));
    await symlink(path.join(outside, "linked"), path.join(root, "linkedRepo"));
    expect((await discoverChildRepos(root)).repoRoots).toEqual([]);
  });

  it("stops at the repository cap and says so", async () => {
    const root = await tempRoot();
    for (const name of ["r1", "r2", "r3"]) await repo(path.join(root, name));
    const found = await discoverChildRepos(root, { maxRepos: 2 });
    expect(found.repoRoots).toHaveLength(2);
    expect(found.truncated).toBe(true);
  });

  it("returns the folder itself when it became a repository", async () => {
    const root = await repo(await tempRoot());
    expect((await discoverChildRepos(root)).repoRoots).toEqual([root]);
  });

  it("returns nothing for a folder that is gone", async () => {
    const root = await tempRoot();
    expect(await discoverChildRepos(path.join(root, "gone"))).toEqual({
      repoRoots: [],
      truncated: false,
    });
  });
});
