import { setTimeout as pause } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { koffiEntry } from "../koffiEntry";
import { hostPlatform } from "../platform";

export const STOP_LIMIT_MS = 60_000;
const RECORD_MS = 5_000;
const FILE_WORK_EVERY_MS = 50;

const going = new Set<string>();
let changed = () => {};

export async function stopStep<T>(name: string, work: () => T | Promise<T>): Promise<T> {
  going.add(name);
  changed();
  try {
    return await work();
  } finally {
    going.delete(name);
    changed();
  }
}

const fileWorkGoesOn = () =>
  process.getActiveResourcesInfo().some((name) => /^(FSReq|CloseReq)/.test(name));

export function fileWorkEnded(): Promise<void> {
  return stopStep("fileWork", async () => {
    while (fileWorkGoesOn()) await pause(FILE_WORK_EVERY_MS);
  });
}

const GOING = 0;
const FINISHED = 1;
const RECORDED = 3;

// i18n-exempt: code the limit's thread runs, and a line of the run's own log
const THREAD_SOURCE = String.raw`
const { writeSync } = require("node:fs");
const { parentPort, receiveMessageOnPort, workerData } = require("node:worker_threads");
const { state, limitMs, recordMs, exitCode, koffiPath, libc } = workerData;
const GOING = 0;
const OVER = 2;
Atomics.wait(state, 0, GOING, limitMs);
if (Atomics.compareExchange(state, 0, GOING, OVER) === GOING) {
  let steps = [];
  for (let next; (next = receiveMessageOnPort(parentPort)); ) steps = next.message;
  const line =
    "The stop took longer than " + limitMs / 1000 + " s, so the run ends now with code " +
    exitCode + ". Still going: " + (steps.join(", ") || "nothing it names") + ".";
  try {
    writeSync(2, "[infinitary] " + line + "\n");
  } catch {}
  parentPort.postMessage(line);
  Atomics.wait(state, 0, OVER, recordMs);
  try {
    require(koffiPath).load(libc).func("void _exit(int code)")(exitCode);
  } catch {}
  process.kill(process.pid, "SIGKILL");
}
`;

export function limitStop(options: {
  exitCode: number;
  limitMs?: number;
  record: (line: string, recorded: () => void) => void;
}): () => boolean {
  const state = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Worker(THREAD_SOURCE, {
    eval: true,
    workerData: {
      state,
      limitMs: options.limitMs ?? STOP_LIMIT_MS,
      recordMs: RECORD_MS,
      exitCode: options.exitCode,
      koffiPath: koffiEntry(),
      libc: hostPlatform() === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6",
    },
  });
  thread.on("message", (line: string) =>
    options.record(line, () => {
      Atomics.store(state, 0, RECORDED);
      Atomics.notify(state, 0);
    }),
  );
  thread.on("error", (error) =>
    // i18n-exempt: the run's own log, never shown to a person.
    process.stderr.write(`[infinitary] The stop has no limit: ${(error as Error).message}\n`),
  );
  changed = () => thread.postMessage([...going]);
  changed();
  return () => {
    const finished = Atomics.compareExchange(state, 0, GOING, FINISHED) === GOING;
    Atomics.notify(state, 0);
    return finished;
  };
}
