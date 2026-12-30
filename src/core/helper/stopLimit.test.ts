import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

vi.setConfig({ testTimeout: 30_000 });

const NO_TIMERS = ["prlimit", "--sigpending=0"];
const NO_THREADS = `
  const threads = (await import("node:worker_threads")).default;
  threads.Worker = class { constructor() { throw new Error("no thread starts"); } };
  (await import("node:module")).syncBuiltinESMExports();
`;

async function stopInItsOwnProcess(options: {
  limitMs?: number;
  stop: string;
  pipe?: string;
  before?: string;
  under?: string[];
}): Promise<{ code: number | null; said: string; log: string }> {
  const { limitMs = 500, stop, pipe = "", before = "", under = [] } = options;
  const file = join(scratchDir("stop-limit-"), "stop.mjs");
  writeFileSync(
    file,
    `
    const { pathToFileURL } = await import("node:url");
    const { appendFile } = await import("node:fs/promises");
    const { writeSync } = await import("node:fs");
    const { Worker } = await import("node:worker_threads");
    ${before}
    const { limitLinuxStop, stopStep } = await import(pathToFileURL(process.env.SOURCE).href);
    limitLinuxStop({
      exitCode: 75,
      limitMs: ${limitMs},
      record: () => writeSync(1, "recorded"),
    });
    ${stop}
  `,
  );
  const [program = process.execPath, ...args] = [
    ...under,
    process.execPath,
    "--no-warnings",
    "--experimental-transform-types",
    "--import",
    join(__dirname, "..", "..", "..", "tests", "helpers", "sourceImports.preload.mjs"),
    file,
  ];
  const child = spawn(program, args, {
    env: { PATH: process.env.PATH ?? "", SOURCE: join(__dirname, "stopLimit.ts"), PIPE: pipe },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 25_000,
    killSignal: "SIGKILL",
  });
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

const limitLine = (steps: string) =>
  `[infinitary] The stop took longer than 0.5 s, so the run ends now with code 75. Still going: ${steps}.\n`;

describe.skipIf(process.platform !== "linux")("the limit on an updated run's whole stop", () => {
  it("ends a stop held by a write that never returns", async () => {
    const ended = await stopInItsOwnProcess({
      stop: `await stopStep("connections", () => {});
        await stopStep("core", () => stopStep("lineWritten", () => appendFile(process.env.PIPE, "line")));`,
      pipe: pipesNothingAnswers(),
    });
    expect(ended).toEqual({ code: 75, said: "recorded", log: limitLine("core, lineWritten") });
  });

  it("ends an exit held by reads and writes that never return", async () => {
    const ended = await stopInItsOwnProcess({
      stop: `new Worker("require('node:fs').readFileSync(process.env.PIPE)", { eval: true });
        appendFile(process.env.PIPE + "-write", "line");
        await stopStep("core", () => new Promise((resolve) => setTimeout(resolve, 200)));
        process.exit(0);`,
      pipe: pipesNothingAnswers(),
    });
    expect(ended.code, ended.log).toBe(75);
  });

  it("ends a stop whose main thread never yields", async () => {
    const ended = await stopInItsOwnProcess({
      stop: `await stopStep("crew", () => { for (;;); });`,
    });
    expect(ended).toEqual({ code: 75, said: "", log: limitLine("crew") });
  });

  it("ends that stop with the same code when the system refuses its timer", async () => {
    const ended = await stopInItsOwnProcess({
      stop: `await stopStep("crew", () => { for (;;); });`,
      under: NO_TIMERS,
    });
    expect(ended).toEqual({
      code: 75,
      said: "",
      log: expect.stringContaining(`the system started no timer\n${limitLine("crew")}`),
    });
  });

  it("ends an exit held by such writes with the same code when the system refuses its timer", async () => {
    const ended = await stopInItsOwnProcess({
      stop: `appendFile(process.env.PIPE, "line");
        await stopStep("core", () => new Promise((resolve) => setTimeout(resolve, 200)));
        process.exit(75);`,
      pipe: pipesNothingAnswers(),
      under: NO_TIMERS,
    });
    expect(ended.code, ended.log).toBe(75);
  });

  it("goes on with the stop, still limited, when its thread does not start", async () => {
    const ended = await stopInItsOwnProcess({
      before: NO_THREADS,
      stop: `writeSync(1, "goes on"); await stopStep("crew", () => { for (;;); });`,
    });
    expect(ended).toEqual({
      code: 75,
      said: "goes on",
      log: expect.stringContaining("no thread starts"),
    });
  });

  it("leaves the end to a stop that finishes in time", async () => {
    const ended = await stopInItsOwnProcess({
      limitMs: 20_000,
      stop: `const { promise: laterThreadWaited, resolve } = Promise.withResolvers();
        new Worker("setTimeout(() => {}, 500)", { eval: true }).once("exit", resolve);
        await stopStep("core", () => laterThreadWaited);
        process.exit(0);`,
    });
    expect(ended).toEqual({ code: 0, said: "", log: "" });
  });
});
