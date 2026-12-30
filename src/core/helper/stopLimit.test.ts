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
    const { Worker } = await import("node:worker_threads");
    const { limitStop, stopStep } = await import(pathToFileURL(process.env.SOURCE).href);
    limitStop({
      exitCode: 75,
      limitMs: ${limitMs},
      record: (line, end) => process.stdout.write("recorded: " + line + "\\n", end),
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

function pipesNothingAnswers(): string {
  const pipe = join(scratchDir("stop-limit-pipe-"), "journal");
  expect(spawnSync("mkfifo", [pipe, `${pipe}-write`]).status).toBe(0);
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
      pipesNothingAnswers(),
    );
    expect(ended).toEqual({
      code: LIMIT_EXIT,
      said: `recorded: ${line(0.5, "core, lineWritten")}\n`,
      log: `[infinitary] ${line(0.5, "core, lineWritten")}\n`,
    });
  });

  it.skipIf(!POSIX)("ends an exit held by reads and writes that never return", async () => {
    const ended = await stopInItsOwnProcess(
      500,
      `new Worker("require('node:fs').readFileSync(process.env.PIPE)", { eval: true });
       appendFile(process.env.PIPE + "-write", "line");
       await stopStep("core", () => new Promise((resolve) => setTimeout(resolve, 200)));
       process.exit(0);`,
      pipesNothingAnswers(),
    );
    expect(ended.code, ended.log).toBe(LIMIT_EXIT);
  });

  it("ends a stop whose main thread never yields", async () => {
    const ended = await stopInItsOwnProcess(500, `await stopStep("crew", () => { for (;;); });`);
    expect(ended).toEqual({
      code: LIMIT_EXIT,
      said: "",
      log: `[infinitary] ${line(0.5, "crew")}\n`,
    });
  });

  it("leaves the end to a stop that finishes in time", async () => {
    const ended = await stopInItsOwnProcess(
      20_000,
      `await stopStep("core", () => new Promise((resolve) => setTimeout(resolve, 100)));
       process.exit(0);`,
    );
    expect(ended).toEqual({ code: 0, said: "", log: "" });
  });
});
