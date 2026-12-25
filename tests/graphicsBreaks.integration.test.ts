import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

// Check only, never merged: applies each deliberate break to a copy of this version and runs the test that should refuse it.
const PARTS = 3;
const temp = process.env.RUNNER_TEMP ?? "/tmp";
const record = join(temp, "graphics-breaks.txt");

it("each deliberate break is caught", async () => {
  if (!existsSync(record)) {
    const parts = await Promise.all(
      Array.from({ length: PARTS }, async (_, part) => {
        const copy = mkdtempSync(join(temp, "breaks-"));
        for (const name of readdirSync("."))
          if (name !== "node_modules") cpSync(name, join(copy, name), { recursive: true, verbatimSymlinks: true });
        symlinkSync(join(process.cwd(), "node_modules"), join(copy, "node_modules"));
        const out = join(copy, "..", `breaks-${part}.txt`);
        await promisify(execFile)("python3", [join(copy, "tests/graphicsBreaks.py"), copy, out, String(part), String(PARTS)], { maxBuffer: 1e8 });
        return readFileSync(out, "utf8");
      }),
    );
    writeFileSync(record, parts.join(""));
  }
  const text = readFileSync(record, "utf8");
  for (const line of text.split("\n")) console.log(`BREAKS ${line}`);
  expect(text.match(/^caught:/gm)).toHaveLength(23);
  expect(text).not.toMatch(/NOT |unbroken .*exit 1/);
}, 590_000);
