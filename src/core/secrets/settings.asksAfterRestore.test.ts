import { SECRET_ASK_CARD_WORDS, secretKeepFields } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { fixture, INPUT } from "../../../tests/helpers/settingsHome";
import type { RecoveryFiles } from "./recoveryArchive";

function withBackups() {
  const f = fixture();
  let backup: RecoveryFiles | undefined;
  const settings = f.make(true, {
    chooseSave: async () => async (files) => {
      backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
      return "saved";
    },
    chooseRestore: async () => {
      if (!backup) throw new Error("No fixture backup.");
      return { archive: Buffer.from(backup.archive), key: Buffer.from(backup.key) };
    },
  });
  return { f, settings };
}

describe("waiting asks through a Secrets restore", () => {
  it("a waiting ask to keep a secret stays up through a restore, drawn again with a new pass", async () => {
    const { f, settings } = withBackups();
    await settings.put(INPUT);
    await settings.action({ kind: "backup-recovery" });
    await settings.askToKeep("task-a", {
      id: "checkout",
      reason: "Charge the test card in the checkout tests",
      secrets: [{ name: "Stripe test key", place: "Test" }],
    });
    const asked = f.cards.at(-1);
    if (!asked) throw new Error("The ask raised no card.");
    await settings.action({ kind: "restore-recovery" });
    await vi.waitFor(() => expect(f.cards.at(-1)).not.toBe(asked));
    const again = f.cards.at(-1);
    expect(again?.id).toBe(asked.id);
    expect(f.withdrawn).not.toContain(asked.id);
    expect(again?.actions.map((action) => action.label)).toEqual(
      asked.actions.map((action) => action.label),
    );
    const passes = new Set(asked.actions.map((action) => action.id));
    expect(again?.actions.some((action) => passes.has(action.id))).toBe(false);
  });

  it("a waiting ask makes a replaced secret new again when a restore removed it", async () => {
    const { f, settings } = withBackups();
    await settings.put({
      ref: "other",
      label: "Other secret",
      value: "invented_other_value",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "Test",
    });
    await settings.action({ kind: "backup-recovery" });
    await settings.put(INPUT);
    await settings.askToKeep("task-a", {
      id: "checkout",
      reason: "Charge the test card in the checkout tests",
      secrets: [{ replace: INPUT.ref }],
    });
    const asked = f.cards.at(-1);
    if (!asked) throw new Error("The ask raised no card.");
    const first = secretKeepFields({ ...asked, author: "host" });
    expect(first?.fields[0]?.replaces?.ref).toBe(INPUT.ref);
    await settings.action({ kind: "restore-recovery" });
    await vi.waitFor(() => expect(f.cards.at(-1)).not.toBe(asked));
    const again = f.cards.at(-1);
    if (!again) throw new Error("The restored ask raised no card.");
    const keep = secretKeepFields({ ...again, author: "host" });
    expect(keep?.fields).toEqual([{ id: "s1", name: INPUT.label, place: INPUT.environment }]);
    expect(again?.title).toBe(SECRET_ASK_CARD_WORDS.title([INPUT.label], false));
    expect(f.withdrawn).not.toContain(asked.id);
  });
});
