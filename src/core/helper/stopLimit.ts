import { Worker } from "node:worker_threads";
import koffi from "koffi";
import { hostPlatform } from "../platform";

export const STOP_LIMIT_MS = 60_000;
const RECORD_MS = 5_000;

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

// i18n-exempt: code the limit's thread runs, and a line of the run's own log
const THREAD_SOURCE = String.raw`
const { writeSync } = require("node:fs");
const { parentPort, workerData } = require("node:worker_threads");
const { limitMs, recordMs, exitCode } = workerData;
let steps = [];
parentPort.on("message", (going) => {
  steps = going;
});
setTimeout(() => {
  setTimeout(() => process.kill(process.pid, "SIGKILL"), 2 * recordMs);
  const line =
    "The stop took longer than " + limitMs / 1000 + " s, so the run ends now with code " +
    exitCode + ". Still going: " + (steps.join(", ") || "exit") + ".";
  parentPort.postMessage(line);
  writeSync(2, "[infinitary] " + line + "\n");
}, limitMs);
`;

// i18n-exempt: native function signatures, never shown to a person.
const SIGNATURES = {
  find: "void *dlsym(intptr_t library, const char *name)",
  exit: "void _exit(int code)",
  timeAfter: "uint64_t dispatch_time(uint64_t from, int64_t nanoseconds)",
  queue: "void *dispatch_get_global_queue(intptr_t kind, uintptr_t flags)",
  callAt: "void dispatch_after_f(uint64_t at, void *queue, intptr_t value, void *call)",
};

const CLOCK_MONOTONIC = 1;
const SIGEV_THREAD = 2;

function endOnLinux(exitCode: number, afterMs: number): () => void {
  const system = koffi.load("librt.so.1");
  const defaultLookup = 0;
  const exitAddress = system.func(SIGNATURES.find)(defaultLookup, "_exit");
  const event = koffi.struct({
    value: "int64",
    signal: "int",
    notify: "int",
    call: "void *",
    attributes: "void *",
    unused: koffi.array("uint8", 32),
  });
  const times = koffi.struct({
    everySeconds: "int64",
    everyNanoseconds: "int64",
    seconds: "int64",
    nanoseconds: "int64",
  });
  const timer: [unknown] = [null];
  const created = system.func("timer_create", "int", [
    "int",
    koffi.pointer(event),
    koffi.out(koffi.pointer("void *")),
  ])(
    CLOCK_MONOTONIC,
    {
      value: exitCode,
      signal: 0,
      notify: SIGEV_THREAD,
      call: exitAddress,
      attributes: null,
      unused: new Array(32).fill(0),
    },
    timer,
  );
  const started =
    created === 0 &&
    system.func("timer_settime", "int", ["void *", "int", koffi.pointer(times), "void *"])(
      timer[0],
      0,
      {
        everySeconds: 0,
        everyNanoseconds: 0,
        seconds: Math.floor(afterMs / 1000),
        nanoseconds: (afterMs % 1000) * 1e6,
      },
      null,
    ) === 0;
  if (!started) throw new Error("the system started no timer");
  const exit = system.func(SIGNATURES.exit);
  return () => exit(exitCode);
}

function endOnMac(exitCode: number, afterMs: number): () => void {
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const defaultLookup = -2;
  const exitAddress = system.func(SIGNATURES.find)(defaultLookup, "_exit");
  const at = system.func(SIGNATURES.timeAfter)(0, afterMs * 1e6);
  const queue = system.func(SIGNATURES.queue)(0, 0);
  system.func(SIGNATURES.callAt)(at, queue, exitCode, exitAddress);
  const exit = system.func(SIGNATURES.exit);
  return () => exit(exitCode);
}

function endProcessAfter(exitCode: number, afterMs: number): () => void {
  const byForce = () => void process.kill(process.pid, "SIGKILL");
  try {
    const platform = hostPlatform();
    if (platform === "win32") return byForce;
    return (platform === "darwin" ? endOnMac : endOnLinux)(exitCode, afterMs);
  } catch (error) {
    // i18n-exempt: the run's own log, never shown to a person.
    process.stderr.write(`[infinitary] The stop has no timer: ${(error as Error).message}\n`);
    return byForce;
  }
}

export function limitStop(options: {
  exitCode: number;
  limitMs?: number;
  record: (line: string, end: () => void) => void;
}): void {
  const { exitCode, limitMs = STOP_LIMIT_MS, record } = options;
  const end = endProcessAfter(exitCode, limitMs + RECORD_MS);
  const thread = new Worker(THREAD_SOURCE, {
    eval: true,
    workerData: { limitMs, recordMs: RECORD_MS, exitCode },
  });
  thread.on("message", (line: string) => record(line, end));
  thread.on("error", (error) =>
    // i18n-exempt: the run's own log, never shown to a person.
    process.stderr.write(`[infinitary] The stop's thread failed: ${(error as Error).message}\n`),
  );
  changed = () => thread.postMessage([...going]);
  changed();
}
