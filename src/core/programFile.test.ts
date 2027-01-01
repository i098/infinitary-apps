import { createHash } from "node:crypto";
import {
  appendFileSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { digestFile } from "./programFile";

const PIECE = 64 * 1024;
const LIMIT = 16 * 1024 * 1024;

const sha256Of = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

async function loopTurns(work: () => Promise<unknown>): Promise<number> {
  let turns = 0;
  let running = true;
  const tick = () => {
    if (!running) return;
    turns += 1;
    setImmediate(tick);
  };
  setImmediate(tick);
  try {
    await work();
  } finally {
    running = false;
  }
  return turns;
}

it("gives the sha256 digest at every size around the stream piece and the one-read limit", async () => {
  const path = join(scratchDir("program-file-"), "file");
  const sizes = [0, 1, PIECE - 1, PIECE, PIECE + 1, LIMIT - 1, LIMIT, LIMIT + 1];
  for (const [index, size] of sizes.entries()) {
    const bytes = Buffer.alloc(size, index + 1);
    writeFileSync(path, bytes);
    expect(await digestFile(path), `size ${size}`).toBe(sha256Of(bytes));
  }
}, 60_000);

it("reads a regular file up to 16 MB in one read, not one turn per stream piece", async () => {
  const path = join(scratchDir("program-file-"), "file");
  for (const size of [0, 2 * 1024 * 1024, LIMIT]) {
    writeFileSync(path, Buffer.alloc(size, 7));
    expect(await loopTurns(() => digestFile(path)), "size " + size).toBeLessThanOrEqual(4);
  }
}, 60_000);

it("streams a regular file above 16 MB in pieces", async () => {
  const path = join(scratchDir("program-file-"), "file");
  writeFileSync(path, "");
  truncateSync(path, LIMIT + 1);
  expect(await loopTurns(() => digestFile(path))).toBeGreaterThan(10);
  expect(await digestFile(path)).toBe(sha256Of(Buffer.alloc(LIMIT + 1)));
}, 60_000);

it.runIf(process.platform === "linux")(
  "gives the right digest of a file whose contents outgrow the size it reports",
  async () => {
    const path = "/proc/version";
    expect(await digestFile(path)).toBe(sha256Of(readFileSync(path)));
  },
);

it.runIf(process.platform !== "win32")("streams a file that is not a regular file", async () => {
  expect(await digestFile("/dev/null")).toBe(sha256Of(""));
});

it("rejects a missing file and a folder", async () => {
  const dir = scratchDir("program-file-");
  await expect(digestFile(join(dir, "missing"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(digestFile(dir)).rejects.toMatchObject({ code: "EISDIR" });
});

it("gives a new digest after a change or a replacement, and rejects a removed file", async () => {
  const path = join(scratchDir("program-file-"), "program");
  writeFileSync(path, "first");
  expect(await digestFile(path)).toBe(sha256Of("first"));
  appendFileSync(path, " and more");
  expect(await digestFile(path)).toBe(sha256Of("first and more"));
  writeFileSync(`${path}.new`, "replaced");
  renameSync(`${path}.new`, path);
  expect(await digestFile(path)).toBe(sha256Of("replaced"));
  rmSync(path);
  await expect(digestFile(path)).rejects.toMatchObject({ code: "ENOENT" });
});
