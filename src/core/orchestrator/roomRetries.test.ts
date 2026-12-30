/**
 * INF-13309's audit, finding 3, which the captain chose to build: a start
 * that failed for want of room starts again by itself once a reading shows
 * room, on the go it already had (docs/task-graph.md, "A start that found no
 * room"). Each case drives a real CrewSupervisor and a real Router through
 * the crew harness, as the spent allowance's own cases do.
 */

import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { AT, CODEX, row, snapshot } from "../../../tests/helpers/placedWorkRecord";
import {
  LOCAL,
  opus,
  type SpentReading,
  spentClaudeRouter,
} from "../../../tests/helpers/spentClaudeRouter";
import { buildModelsCatalog } from "../quota/catalog";
import type { QuotaService } from "../quota/quotaService";
import { AccountSelector } from "../routing/accountRouter";
import { PlacedWorkScores } from "../routing/placedWork";
import { Router } from "../routing/router";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { spentStartCardId } from "./spentStarts";

fakeCrewTimersEachTest();

const HOUR = 60 * 60 * 1000;

function world(
  local?: SpentReading["local"],
  picked?: {
    selectForSpawn: (reading: SpentReading) => string | undefined;
    pin?: boolean;
    emptyLevels?: boolean;
  },
) {
  const reading: SpentReading = {
    resetsAtMs: Date.now() + 3 * HOUR,
    ...(local ? { local } : {}),
    ...(picked?.emptyLevels ? { emptyLevels: true } : {}),
  };
  const harness = setup(fakeCrewmate(), {
    realRouter: (db) => {
      if (picked?.pin)
        new SettingsStore(db).setRoutingSettings({ dynamicRouting: true, pins: [opus] });
      return spentClaudeRouter(db, reading);
    },
    accountlessServes: () => local !== undefined,
    accounts: {
      selectForSpawn: () => (picked ? picked.selectForSpawn(reading) : "acct_claude"),
      reselectForResume: () => ({ changed: false }),
      labelOf: () => "Claude",
    },
  });
  const commission = (title: string) =>
    harness.supervisor.intake.commission({
      title,
      intent: intentOf(title.toLowerCase()),
      shape: { intelligence: "high" },
    });
  return { ...harness, reading, commission };
}

describe("a failed start that found no room", () => {
  it("starts again by itself once a reading shows room, and the spent card's wake no longer asks the first mate to start it", async () => {
    const { commission, supervisor, reading, sessionSpecs, opWakes, tasks } = world();
    const first = await commission("Rework the sync engine");
    await first.started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    const id = first.taskId;
    expect(tasks.get(id)?.status).toBe("open");
    expect(tasks.get(id)?.startNotice).toContain('"room":{"device":"local"');
    const opened = sessionSpecs.length;
    // A reading with no room starts nothing.
    await supervisor.starts.allowanceRead("local");
    await supervisor.watch.sweepGates(Date.now());
    await tick();
    expect(tasks.get(id)?.status).toBe("open");
    expect(tasks.get(id)?.startPolicy).toBe("on-request");
    reading.opusLeft = 40;
    await supervisor.starts.allowanceRead("local");
    expect(tasks.get(id)?.startPolicy).toBe("when-ready");
    // The ready sweep, which runs each minute and after every reading, starts it on its go.
    await supervisor.watch.sweepGates(Date.now());
    await tick();
    expect(tasks.get(id)?.status).toBe("active");
    expect(sessionSpecs.length).toBe(opened + 1);
    // The spent allowance's group, weighed after it, has no stopped task left to tell.
    expect(opWakes.filter((sent) => sent.line.includes("has room again before its reset"))).toEqual(
      [],
    );
  });

  // INF-20903: a models.json model placed in a level is room for a start, but no sign that the
  // spent allowance is back.
  it("starts again on a models.json model once the person places it, without saying the allowance is back", async () => {
    const { commission, supervisor, reading, sessionSpecs, cardStore, opWakes, tasks } = world({
      "llama-9": null,
    });
    const { taskId, started } = await commission("Rework the sync engine");
    await started;
    await tick();
    await vi.advanceTimersByTimeAsync(5_000);
    await supervisor.starts.allowanceRead("local");
    expect(tasks.get(taskId)?.startPolicy).toBe("on-request");
    reading.place?.("llama-9", "medium");
    // The spent card's own weighing, before the task leaves its group.
    await supervisor.starts.spent.allowanceRead("local");
    await supervisor.starts.allowanceRead("local");
    expect(tasks.get(taskId)?.startPolicy).toBe("when-ready");
    await supervisor.watch.sweepGates(Date.now());
    await tick();
    expect(tasks.get(taskId)?.status).toBe("active");
    expect(sessionSpecs.map((spec) => spec.model)).toEqual([{ provider: LOCAL, id: "llama-9" }]);
    expect(cardStore.resolutionOf(spentStartCardId("local", "high"))?.action).not.toBe(
      m.cardSpentStartBack(),
    );
    expect(opWakes.filter((sent) => sent.line.includes("has room again before its reset"))).toEqual(
      [],
    );
  });

  it.each([
    ["the levels hold only spent models", undefined],
    ["the person's own levels hold no model at all", {}],
  ])(
    "waits for a model pinned in Settings while %s, spends no try on a reading with nothing left, and starts once it has room",
    async (_, local) => {
      const { commission, supervisor, reading, sessionSpecs, tasks } = world(local, {
        pin: true,
        emptyLevels: local !== undefined,
        selectForSpawn: (read) => (read.opusLeft ? "acct_claude" : undefined),
      });
      const { taskId, started } = await commission("Rework the sync engine");
      await started;
      await tick();
      const notice = () => JSON.parse(tasks.get(taskId)?.startNotice ?? "null");
      expect(notice()).toMatchObject({
        reason: expect.stringContaining("Claude allowance for hard tasks is spent; it resets"),
        room: { device: "local", resets: reading.resetsAtMs },
      });
      await supervisor.starts.allowanceRead("local");
      await supervisor.watch.sweepGates(Date.now());
      await tick();
      expect(tasks.get(taskId)).toMatchObject({ status: "open", startPolicy: "on-request" });
      expect(notice().room.tried).toBeUndefined();
      reading.opusLeft = 90;
      await supervisor.starts.allowanceRead("local");
      await supervisor.watch.sweepGates(Date.now());
      await tick();
      expect(tasks.get(taskId)?.status).toBe("active");
      expect(sessionSpecs.map((spec) => spec.model)).toEqual([opus]);
    },
  );

  it.each([
    ["tries it once for each reset", false, [1, 2, 3, 3]],
    ["tries nothing more after a person stopped it", true, [1, 1, 1, 1]],
  ])(
    "waits for the model a task names while another model at its level has room, and %s",
    async (_, stopped, tries) => {
      let asked = 0;
      const { supervisor, reading, sessionSpecs, tasks } = world(undefined, {
        selectForSpawn: (read) => {
          asked += 1;
          read.opusLeft = 0;
          return undefined;
        },
      });
      reading.more = [{ id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", level: "high" }];
      const { taskId, started } = await supervisor.intake.commission({
        title: "Rework the sync engine",
        intent: intentOf("rework the sync engine"),
        shape: { intelligence: "low", override_model_id: `${opus.provider}/${opus.id}` },
      });
      await started;
      const read = async (opusLeft: number) => {
        reading.opusLeft = opusLeft;
        await supervisor.starts.allowanceRead("local");
        await supervisor.watch.sweepGates(Date.now());
        await tick();
        return asked;
      };
      expect(await read(0)).toBe(0);
      expect(tasks.get(taskId)).toMatchObject({ status: "open", startPolicy: "when-ready" });
      const tried = [await read(90)];
      expect(JSON.parse(tasks.get(taskId)?.startNotice ?? "null")?.room).toEqual({
        device: "local",
        resets: reading.resetsAtMs,
      });
      if (stopped) tasks.starts.declareCaptainStop(taskId, "firstmate");
      reading.resetsAtMs = Date.now() + 8 * HOUR;
      for (let again = 0; again < 3; again++) tried.push(await read(90));
      expect(tried).toEqual(tries);
      expect(sessionSpecs).toEqual([]);
    },
  );

  it.each([
    ["lists only other models", { lists: "gpt-6.1-terra" }],
    ["is withheld", { withheld: "sign-in refused" }],
  ])(
    "waits for the one account that could take the pinned model while the other %s, and starts on it once it has room",
    async (_, other: { lists?: string; withheld?: string }) => {
      vi.setSystemTime(AT);
      const model = { provider: CODEX.provider, id: CODEX.id };
      const left = { "acct-a": 0, "acct-b": 60 };
      const rows = () => Object.entries(left).map(([id, percent]) => row("codex", id, percent));
      const latest = () => snapshot(Date.now(), rows());
      let selector: AccountSelector | undefined;
      const accounts = () => {
        if (!selector) throw new Error("The router is built first.");
        return selector;
      };
      const { supervisor, sessionSpecs, tasks } = setup(fakeCrewmate(), {
        realRouter: (db) => {
          const settings = new SettingsStore(db);
          settings.setRoutingSettings({ dynamicRouting: true, pins: [model] });
          const decisions = new DecisionStore(db);
          const placedWork = new PlacedWorkScores(db, settings);
          selector = new AccountSelector({
            decisions,
            placedWork,
            quota: { latest },
            flagshipAccountId: () => null,
            accountModels: () => [
              { accountId: "acct-a", models: [model] },
              { accountId: "acct-b", models: [{ ...model, id: other.lists ?? model.id }] },
            ],
            pool: {
              list: () =>
                Object.keys(left).map((id) => ({
                  id,
                  providerId: model.provider,
                  label: id,
                  enabled: true,
                })),
              connectedSync: () => true,
              withheldReason: (id) => (id === "acct-b" ? other.withheld : undefined),
              pinnedAccount: () => undefined,
              markSelected: () => {},
            },
          });
          return new Router({
            settings,
            decisions,
            placedWork,
            quota: {
              latest,
              latestModels: () =>
                buildModelsCatalog([CODEX], rows(), new Date(AT).toISOString(), Date.now()),
            } as unknown as QuotaService,
            availableModels: () => [CODEX],
            crewAccount: (...asked) => accounts().crewAccount(...asked),
          });
        },
        accountlessServes: () => false,
        accounts: {
          selectForSpawn: (id, provider, crew) => accounts().selectForSpawn(id, provider, crew),
          reselectForResume: () => ({ changed: false }),
          labelOf: (id) => id,
        },
      });
      const { taskId, started } = await supervisor.intake.commission({
        title: "Rework the sync engine",
        intent: intentOf("rework the sync engine"),
        shape: { intelligence: "medium" },
      });
      await started;
      await tick();
      const spent = {
        reason: expect.stringContaining("Codex allowance for normal tasks is spent; it resets"),
        room: { device: "local", resets: row("codex").windows[0]?.resetsAtMs },
      };
      for (let reading = 0; reading < 3; reading++) {
        expect(tasks.get(taskId)).toMatchObject({ status: "open", startPolicy: "on-request" });
        expect(JSON.parse(tasks.get(taskId)?.startNotice ?? "null")).toEqual({
          at: expect.any(Number),
          ...spent,
        });
        await supervisor.starts.allowanceRead("local");
        await supervisor.watch.sweepGates(Date.now());
        await tick();
      }
      expect(sessionSpecs).toEqual([]);
      left["acct-a"] = 90;
      await supervisor.starts.allowanceRead("local");
      await supervisor.watch.sweepGates(Date.now());
      await tick();
      expect(tasks.get(taskId)).toMatchObject({ status: "active", accountId: "acct-a" });
      expect(sessionSpecs.map((spec) => spec.model)).toEqual([model]);
    },
  );

  it("keeps the reset when the allowance is spent between the model's choice and the account's", async () => {
    const { commission, supervisor, reading, sessionSpecs, tasks } = world(undefined, {
      selectForSpawn: (read) => {
        if (sessionSpecs.length === 0 && read.opusLeft === 1) read.opusLeft = 0;
        return read.opusLeft ? "acct_claude" : undefined;
      },
    });
    reading.opusLeft = 1;
    const { taskId, started } = await commission("Rework the sync engine");
    await started;
    await tick();
    expect(JSON.parse(tasks.get(taskId)?.startNotice ?? "null")).toMatchObject({
      reason: expect.stringContaining("allowance for hard tasks is spent"),
      room: { device: "local", resets: reading.resetsAtMs },
    });
    reading.opusLeft = 90;
    await supervisor.starts.allowanceRead("local");
    await supervisor.watch.sweepGates(Date.now());
    await tick();
    expect(tasks.get(taskId)?.status).toBe("active");
    expect(sessionSpecs).toHaveLength(1);
  });
});
