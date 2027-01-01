import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { digestFile } from "./programFile";

const PIECE = 64 * 1024;
const LIMIT = 16 * 1024 * 1024;

const sha256Of = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

afterEach(() => vi.restoreAllMocks());

async function handleProto(path: string) {
  const handle = await open(path, "r");
  try {
    return Object.getPrototypeOf(handle) as {
      read: (...args: unknown[]) => Promise<unknown>;
      createReadStream: (...args: unknown[]) => unknown;
    };
  } finally {
    await handle.close();
  }
}

it("gives the sha256 digest at every size around the stream piece and the one-read limit", async () => {
  const path = join(scratchDir("program-file-"), "file");
  const sizes = [0, 1, PIECE - 1, PIECE, PIECE + 1, LIMIT - 1, LIMIT, LIMIT + 1];
  for (const [index, size] of sizes.entries()) {
    const bytes = Buffer.alloc(size, index + 1);
    writeFileSync(path, bytes);
    expect(await digestFile(path), `size ${size}`).toBe(sha256Of(bytes));
  }
});

it("reads a regular file up to 16 MB with one handle read, not one stream per piece", async () => {
  const path = join(scratchDir("program-file-"), "file");
  writeFileSync(path, "");
  const proto = await handleProto(path);
  const reads = vi.spyOn(proto, "read");
  const streams = vi.spyOn(proto, "createReadStream");
  for (const size of [2 * 1024 * 1024, LIMIT]) {
    writeFileSync(path, Buffer.alloc(size, 7));
    reads.mockClear();
    streams.mockClear();
    expect(await digestFile(path)).toBe(sha256Of(Buffer.alloc(size, 7)));
    expect(reads, "size " + size).toHaveBeenCalledTimes(1);
    expect(streams, "size " + size).not.toHaveBeenCalled();
  }
});

it("streams a regular file above 16 MB in pieces", async () => {
  const path = join(scratchDir("program-file-"), "file");
  writeFileSync(path, "");
  const proto = await handleProto(path);
  const reads = vi.spyOn(proto, "read");
  const streams = vi.spyOn(proto, "createReadStream");
  truncateSync(path, LIMIT + 1);
  expect(await digestFile(path)).toBe(sha256Of(Buffer.alloc(LIMIT + 1)));
  expect(reads.mock.calls.length).toBeGreaterThan(10);
  expect(streams).toHaveBeenCalledTimes(1);
});

it.runIf(process.platform === "linux")(
  "gives the right digest of a file whose contents outgrow the size it reports",
  async () => {
    const path = "/proc/version";
    expect(await digestFile(path)).toBe(sha256Of(readFileSync(path)));
  },
);

it.runIf(process.platform !== "win32")(
  "streams a non-regular file and hashes the opened file when the path is swapped",
  async () => {
    const dir = scratchDir("program-file-");
    const fifo = join(dir, "pipe");
    const replacement = join(dir, "replacement");
    execFileSync("mkfifo", [fifo]);
    writeFileSync(replacement, "replacement");
    const proto = await handleProto(replacement);
    const streams = vi.spyOn(proto, "createReadStream");
    const digest = digestFile(fifo);
    const writer = await open(fifo, "w");
    try {
      await writer.writeFile("streamed bytes");
    } finally {
      await writer.close();
    }
    renameSync(replacement, fifo);
    expect(await digest).toBe(sha256Of("streamed bytes"));
    expect(streams).toHaveBeenCalledTimes(1);
  },
);

it("hashes a file that grows after its reported size", async () => {
  const path = join(scratchDir("program-file-"), "file");
  writeFileSync(path, "first and more");
  const proto = await handleProto(path);
  vi.spyOn(proto, "stat").mockResolvedValue({ isFile: () => true, size: 5 } as unknown as Stats);
  const streams = vi.spyOn(proto, "createReadStream");
  expect(await digestFile(path)).toBe(sha256Of("first and more"));
  expect(streams).toHaveBeenCalledTimes(1);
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
