import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { GitEndpoint } from "./gitEndpoint";

const HELPER = join(__dirname, "../../../../resources/git-credential-infinitary");

function open(dir: string): Promise<GitEndpoint> {
  return GitEndpoint.open({
    keysDir: join(dir, "keys"),
    createdFile: join(dir, "created.json"),
    portFile: join(dir, "port"),
    hosts: () => [],
    signInFor: async () => undefined,
    ownedBranches: () => [],
    workingBranches: () => [],
    log: () => {},
  });
}

function helperSays(keyFile: string): string {
  return spawnSync("sh", [HELPER, "get"], {
    env: { PATH: process.env.PATH, INFINITARY_GIT_KEY: keyFile },
    input: "\n",
    encoding: "utf8",
  }).stdout;
}

async function status(address: string, keyFile: string): Promise<number> {
  const key = readFileSync(keyFile, "utf8").trim();
  const reply = await fetch(
    `${address}/forge/git.example.test/o/r.git/info/refs?service=git-upload-pack`,
    {
      headers: {
        authorization: `Basic ${Buffer.from(`infinitary:${key}`).toString("base64")}`,
        connection: "close",
      },
    },
  );
  return reply.status;
}

describe("a run started before a restart still reaches git", () => {
  it("answers on the same port, with a new key in the same file", async () => {
    const dir = scratchDir("infinitary-git-restart-");
    const before = await open(dir);
    const task = before.taskKey("task-1");
    const fetchOnly = before.fetchKey();
    const push = before.operationKey("any", "push").file;
    const old = [task, fetchOnly].map((file) => readFileSync(file, "utf8"));
    const opened = await status(before.address, task);
    before.close();

    const after = await open(dir);
    after.revive();
    expect(after.address).toBe(before.address);
    for (const [index, file] of [task, fetchOnly].entries()) {
      expect(readFileSync(file, "utf8")).not.toBe(old[index]);
      expect(helperSays(file)).toContain(`password=${readFileSync(file, "utf8").trim()}`);
      expect(await status(after.address, file)).toBe(opened);
    }
    expect(opened).not.toBe(401);
    expect(existsSync(push)).toBe(false);
    after.close();
  });

  it("forgets a closed task's key file", async () => {
    const dir = scratchDir("infinitary-git-restart-");
    const before = await open(dir);
    const task = before.taskKey("task-1");
    before.close();
    const after = await open(dir);
    after.revoke("task-1");
    after.revive();
    expect(existsSync(task)).toBe(false);
    after.close();
  });

  it("gives no key to a child of the last port when another program holds it", async () => {
    const dir = scratchDir("infinitary-git-restart-");
    const before = await open(dir);
    const task = before.taskKey("task-1");
    before.close();
    const other: Server = createServer();
    await new Promise<void>((done) =>
      other.listen(Number(new URL(before.address).port), "127.0.0.1", () => done()),
    );
    const after = await open(dir);
    after.revive();
    after.taskKey("task-1");
    expect(after.address).not.toBe(before.address);
    expect(existsSync(task)).toBe(false);
    after.close();
    await new Promise<void>((done) => other.close(() => done()));
  });
});
