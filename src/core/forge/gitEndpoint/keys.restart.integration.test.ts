import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { GitKeys } from "./keys";

const STEPS = 4;
const OPS = [
  "taskA",
  "taskB",
  "fetch",
  "push",
  "closeA",
  "doneA",
  "quit",
  "crash",
  "portTaken",
] as const;

function sequences(length: number): (typeof OPS)[number][][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((head) => OPS.map((op) => [...head, op]));
}

const read = (file: string) => readFileSync(file, "utf8").trim();

describe("keys stay private across a restart", () => {
  it("opens no key of an earlier run, and keeps only the open tasks' files, keyed anew", () => {
    const root = scratchDir("infinitary-git-keys-");
    for (const [index, sequence] of sequences(STEPS).entries()) {
      const dir = join(root, String(index));
      let port = 1000;
      let keys = new GitKeys(dir, port);
      const held = new Map<string, string>();
      const earlier = new Set<string>();
      let current = new Set<string>();
      let pushes = 0;
      const open = new Set(["a", "b"]);
      const forget = (who: string) => {
        for (const [file, owner] of held) if (owner === who) held.delete(file);
      };
      const hand = (file: string, who: string) => {
        held.set(file, who);
        current.add(read(file));
      };
      for (const op of sequence) {
        if (op === "taskA") hand(keys.task("a"), "a");
        else if (op === "taskB") hand(keys.task("b"), "b");
        else if (op === "fetch") hand(keys.fetchOnly(), "fetch");
        else if (op === "push") {
          current.add(read(keys.operation("any", "push").file));
          pushes += 1;
        } else if (op === "closeA") {
          keys.revoke("a");
          forget("a");
        } else if (op === "doneA") {
          open.delete("a");
        } else {
          for (const key of current) earlier.add(key);
          current = new Set();
          pushes = 0;
          if (op !== "crash") keys.close();
          if (op === "portTaken") {
            port += 1;
            held.clear();
          }
          keys = new GitKeys(dir, port);
          if (!open.has("a")) forget("a");
          keys.revive(open);
          for (const file of held.keys()) current.add(read(file));
        }

        const where = sequence.join(" ");
        for (const key of earlier) expect(keys.owner(key), where).toBeUndefined();
        for (const [file, who] of held) {
          const owner = keys.owner(read(file));
          expect(owner?.kind === "task" ? owner.taskId : owner?.kind, where).toBe(who);
        }
        const kept = readdirSync(dir).filter((file) => file.startsWith(`${port}.`));
        expect(kept.map((file) => join(dir, file)).sort(), where).toEqual([...held.keys()].sort());
        expect(readdirSync(dir).length - kept.length, where).toBe(pushes);
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
