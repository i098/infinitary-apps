import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

vi.setConfig({ testTimeout: 30_000 });

const POSIX = process.platform !== "win32";
const WINDOWS_FORCED_EXIT = 1;
const LIMIT_EXIT = POSIX ? 75 : WINDOWS_FORCED_EXIT;

async function stopInItsOwnProcess(
  limitMs: number,
  stop: string,
  pipe = "",
): Promise<{ code: number | null; said: string; log: string }> {
  const file = join(scratchDir("stop-limit-"), "stop.mjs");
  writeFileSync(
    file,
    `
    const { pathToFileURL } = await import("node:url");
    const { appendFile } = await import("node:fs/promises");
    const { fileWorkEnded, limitStop, stopStep } = await import(pathToFileURL(process.env.SOURCE).href);
    const finished = limitStop({
      exitCode: 75,
      limitMs: ${limitMs},
      record: (line, recorded) => process.stdout.write("recorded: " + line + "\\n", recorded),
    });
    ${stop}
  `,
  );
  const child = spawn(
    process.execPath,
    [
      "--no-warnings",
      "--experimental-transform-types",
      "--import",
      join(__dirname, "..", "..", "..", "tests", "helpers", "sourceImports.preload.mjs"),
      file,
    ],
    {
      env: { PATH: process.env.PATH ?? "", SOURCE: join(__dirname, "stopLimit.ts"), PIPE: pipe },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 25_000,
      killSignal: "SIGKILL",
    },
  );
  let said = "";
  let log = "";
  child.stdout.on("data", (data: Buffer) => {
    said += String(data);
  });
  child.stderr.on("data", (data: Buffer) => {
    log += String(data);
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { code, said, log };
}

function pipeNothingReads(): string {
  const pipe = join(scratchDir("stop-limit-pipe-"), "journal");
  expect(spawnSync("mkfifo", [pipe]).status).toBe(0);
  return pipe;
}

const line = (seconds: number, steps: string) =>
  `The stop took longer than ${seconds} s, so the run ends now with code 75. Still going: ${steps}.`;

describe("the limit on a run's whole stop", () => {
  it.skipIf(!POSIX)("ends a stop held by a write that never returns", async () => {
    const ended = await stopInItsOwnProcess(
      500,
      `await stopStep("connections", () => {});
       await stopStep("core", () => stopStep("lineWritten", () => appendFile(process.env.PIPE, "line")));`,
      pipeNothingReads(),
    );
    expect(ended).toEqual({
      code: LIMIT_EXIT,
      said: `recorded: ${line(0.5, "core, lineWritten")}\n`,
      log: `[infinitary] ${line(0.5, "core, lineWritten")}\n`,
    });
  });

  it.skipIf(!POSIX)("ends a stop that gave up on a write that never returns", async () => {
    const ended = await stopInItsOwnProcess(
      500,
      `appendFile(process.env.PIPE, "line");
       await stopStep("crew", () => {});
       await fileWorkEnded();
       if (finished()) process.exit(0);`,
      pipeNothingReads(),
    );
    expect(ended).toEqual({
      code: LIMIT_EXIT,
      said: `recorded: ${line(0.5, "fileWork")}\n`,
      log: `[infinitary] ${line(0.5, "fileWork")}\n`,
    });
  });

  it("ends a stop whose main thread never yields", async () => {
    const ended = await stopInItsOwnProcess(500, `await stopStep("crew", () => { for (;;); });`);
    expect(ended).toEqual({
      code: LIMIT_EXIT,
      said: "",
      log: `[infinitary] ${line(0.5, "crew")}\n`,
    });
  });

  it("leaves the end to a stop that finished in time, and takes it from one that did not", async () => {
    const wait = (ms: number) =>
      `appendFile(process.env.SOURCE + ".missing/file", "line").catch(() => {});
       await stopStep("core", () => new Promise((resolve) => setTimeout(resolve, ${ms})));
       await fileWorkEnded();
       if (finished()) process.exit(0);
       setInterval(() => {}, 1000);`;
    const [inTime, late] = await Promise.all([
      stopInItsOwnProcess(20_000, wait(100)),
      stopInItsOwnProcess(
        200,
        `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);${wait(0)}`,
      ),
    ]);
    expect(inTime).toEqual({ code: 0, said: "", log: "" });
    expect(late.code).toBe(LIMIT_EXIT);
  });
});
