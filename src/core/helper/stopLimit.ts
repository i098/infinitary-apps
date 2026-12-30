import { Worker } from "node:worker_threads";
import koffi from "koffi";
import { koffiEntry } from "../koffiEntry";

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

const SYSTEM_LIBRARY = "librt.so.1";

// i18n-exempt: native function signatures, never shown to a person.
const SIGNATURES = {
  find: "void *dlsym(intptr_t library, const char *name)",
  exit: "void _exit(int code)",
};

// i18n-exempt: code the limit's thread runs, and a line of the run's own log
const THREAD_SOURCE = String.raw`
const { writeSync } = require("node:fs");
const { parentPort, workerData } = require("node:worker_threads");
const { limitMs, recordMs, exitCode, koffiPath, library, exitSignature } = workerData;
let steps = [];
parentPort.on("message", (going) => {
  steps = going;
});
setTimeout(() => {
  setTimeout(() => require(koffiPath).load(library).func(exitSignature)(exitCode), recordMs);
  try {
    writeSync(
      2,
      "[infinitary] The stop took longer than " + limitMs / 1000 + " s, so the run ends now with code " +
        exitCode + ". Still going: " + (steps.join(", ") || "exit") + ".\n",
    );
  } catch {}
  parentPort.postMessage("over");
}, limitMs);
`;

const CLOCK_MONOTONIC = 1;
const SIGEV_THREAD = 2;

function startExitTimer(
  system: ReturnType<typeof koffi.load>,
  exitCode: number,
  afterMs: number,
): void {
  const defaultLookup = 0;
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
      call: system.func(SIGNATURES.find)(defaultLookup, "_exit"),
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
}

function logFailure(error: unknown): void {
  // i18n-exempt: the run's own log, never shown to a person.
  process.stderr.write(`[infinitary] The stop's limit is not whole: ${(error as Error).message}\n`);
}

function orLog(work: () => void, afterFailure = () => {}): void {
  try {
    work();
  } catch (error) {
    logFailure(error);
    afterFailure();
  }
}

export function limitLinuxStop(options: {
  exitCode: number;
  limitMs?: number;
  record: () => void;
}): void {
  const { exitCode, limitMs = STOP_LIMIT_MS, record } = options;
  orLog(() => {
    const system = koffi.load(SYSTEM_LIBRARY);
    const exit = system.func(SIGNATURES.exit);
    const endWithoutWaiting = () => exit(exitCode);
    orLog(
      () => startExitTimer(system, exitCode, limitMs + RECORD_MS),
      () => process.once("exit", endWithoutWaiting),
    );
    const thread = new Worker(THREAD_SOURCE, {
      eval: true,
      workerData: {
        limitMs,
        recordMs: RECORD_MS,
        exitCode,
        koffiPath: koffiEntry(),
        library: SYSTEM_LIBRARY,
        exitSignature: SIGNATURES.exit,
      },
    });
    thread.on("message", () => {
      record();
      endWithoutWaiting();
    });
    thread.on("error", logFailure);
    changed = () => thread.postMessage([...going]);
    changed();
  });
}
