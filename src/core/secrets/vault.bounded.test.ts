import { expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RootKeys } from "./custody";
import { RECORDS_READ_AT_ONCE, SecretVault } from "./vault";

const reads = vi.hoisted(() => ({ open: 0, mostOpen: 0 }));

vi.mock("node:fs/promises", async (importActual) => {
  const real = await importActual<typeof import("node:fs/promises")>();
  return {
    ...real,
    readFile: async (path: string, encoding: "utf8") => {
      reads.open += 1;
      reads.mostOpen = Math.max(reads.mostOpen, reads.open);
      try {
        return await real.readFile(path, encoding);
      } finally {
        reads.open -= 1;
      }
    },
  };
});

it("lists every record in order, reading files together and never more than the limit", async () => {
  const keys = await RootKeys.open(disposableCustody(), { initialize: true, hasRecords: false });
  if (typeof keys === "string") throw new Error(keys);
  const vault = new SecretVault(scratchDir("secrets-vault-list-"), keys);
  const refs = Array.from({ length: RECORDS_READ_AT_ONCE * 2 + 2 }, (_, at) => `kept-${at}`);
  await Promise.all(refs.map((ref) => vault.put(ref, `Label of ${ref}`, Buffer.from("invented"))));
  reads.mostOpen = 0;
  const listed = (await vault.list()).map((entry) => entry.ref);
  expect(listed).toEqual([...refs].sort((a, b) => a.localeCompare(b)));
  expect(reads.mostOpen).toBe(RECORDS_READ_AT_ONCE);
});
