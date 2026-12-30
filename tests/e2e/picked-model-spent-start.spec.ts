import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { TaskEventStore } from "../../src/core/storage/taskEventStore";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { savedStartNotice } from "../../src/core/tasks/roomRetry";
import * as m from "../../src/shared/i18n/messages.generated";
import { STARTER_SLOTS } from "../../src/shared/modelSlots";
import type { CatalogModelView } from "../../src/shared/quota";
import { CLAUDE_CREW_ACCOUNT, FIRSTMATE_MODEL_KEY, launchClaudeCrew } from "./claudeCrew";
import type { LaunchedApp } from "./launch";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { seedQuotaFixture } from "./quotaFixtures";
import { openGroup, openRecord, recordCard } from "./rails";
import { readSavedData } from "./savedData";
import {
  EASY_TASK_PROMPT_MARKER,
  easyTask,
  HARD_TASK_PROMPT_MARKER,
  hardTask,
} from "./scenarios/hardTask";
import { claudeStarter } from "./starters";

const TITLE = "Oil the capstan";
const NEXT_TITLE = "Coil the spare line";
const PICKED = claudeStarter("medium");
const HOUR = 3_600_000;

const catalogAt = (effectivePercentRemaining: number): CatalogModelView[] =>
  Object.keys(STARTER_SLOTS["anthropic-claude"] ?? {}).map((id) => ({
    provider: "claude",
    id,
    label: id,
    effectivePercentRemaining,
  }));

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function readAllowance(app: LaunchedApp, percentRemaining: number): Promise<void> {
  const dir = await app.app.evaluate(() => process.env.INFINITARY_QUOTA_FIXTURE_DIR as string);
  const snapshot = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8"));
  for (const provider of snapshot.providers)
    for (const window of provider.windows) window.percentRemaining = percentRemaining;
  seedQuotaFixture(
    dir,
    { ...snapshot, fetchedAt: Date.now() },
    { generatedAt: new Date().toISOString(), models: catalogAt(percentRemaining) },
  );
  await app.page.evaluate(() => window.infinitary.quota.refresh());
}

async function ask(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.fill(words);
  await input.press("Enter");
}

const taskNamed = (page: Page, title: string) =>
  page.evaluate(async (wanted) => {
    const task = (await window.infinitary.tasks.board()).tasks.find((row) => row.title === wanted);
    return task && { id: task.id, key: task.key };
  }, title);

test("a task whose picked model is spent waits for the reset and then starts by itself", async () => {
  test.setTimeout(5 * 60_000);
  const asked = Date.now();
  launched = await launchClaudeCrew({
    allowance: { percentRemaining: 0 },
    catalog: catalogAt(0),
    scenarios: [hardTask, easyTask],
  });
  const { page, userDataDir } = launched;
  await page.evaluate(
    async ({ key, id }) => {
      await window.infinitary.models.setSlotMembership(key, "medium", false);
      await window.infinitary.settings.setRouting({
        dynamicRouting: true,
        pins: [{ provider: "anthropic-claude", id }],
      });
    },
    { key: FIRSTMATE_MODEL_KEY, id: PICKED.id },
  );

  const filed = async (title: string) => {
    await expect.poll(() => taskNamed(page, title), { timeout: 60_000 }).toBeTruthy();
    const { id, key } = (await taskNamed(page, title)) as { id: string; key: string };
    const task = () => readSavedData(userDataDir, (db) => new TaskStore(db).get(id));
    const notice = () => savedStartNotice(task()?.startNotice);
    await expect.poll(notice, { timeout: 60_000 }).toBeTruthy();
    return { id, key, task, notice };
  };
  await ask(page, `${HARD_TASK_PROMPT_MARKER} ${TITLE}`);
  const { id, key, task, notice } = await filed(TITLE);
  const retriedAt = () =>
    readSavedData(userDataDir, (db) =>
      new TaskEventStore(db)
        .listFor(id)
        .filter((event) => event.data?.roomRetry)
        .map((event) => event.at),
    );
  const waitLine = async () =>
    (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)).queueWait?.line;

  await openGroup(page, "backlog");
  await openRecord(page, key, id);
  await regionShot(recordCard(page), test.info().outputPath("waiting.png"));
  const failed = notice();
  expect(failed?.reason).toMatch(/Claude allowance for .+ tasks is spent; it resets /);
  expect(failed?.room?.resets).toBeGreaterThan(asked + HOUR);
  const line = await waitLine();
  const waits = m.taskQueueWaitCouldNotStartRetries({ reason: failed?.reason ?? "" });
  expect(line).toContain(waits);
  await expect(recordCard(page)).toContainText(waits);

  await ask(page, `${EASY_TASK_PROMPT_MARKER} ${NEXT_TITLE}`);
  const next = await filed(NEXT_TITLE);
  await page.evaluate(
    (model) => window.infinitary.models.setSlotMembership(model, "low", true),
    FIRSTMATE_MODEL_KEY,
  );
  await readAllowance(launched, 0);
  await expect
    .poll(() => next.task()?.model ?? "", { timeout: 90_000 })
    .toContain(FIRSTMATE_MODEL_KEY);
  expect(notice()).toEqual(failed);
  expect(await waitLine()).toBe(line);
  expect(task()?.accountId ?? null).toBeNull();
  expect(retriedAt()).toEqual([]);

  const refilled = Date.now();
  await readAllowance(launched, 90);
  await expect.poll(() => task()?.accountId, { timeout: 90_000 }).toBe(CLAUDE_CREW_ACCOUNT);
  await expect.poll(() => task()?.model, { timeout: 45_000 }).toContain(PICKED.id);
  await expect.poll(notice, { timeout: 45_000 }).toBeUndefined();
  expect(retriedAt()).toEqual([expect.any(Number)]);
  expect(retriedAt()[0]).toBeGreaterThanOrEqual(refilled);
  await expect.poll(() => task()?.activity, { timeout: 45_000 }).toBe("idle");
  await regionShot(recordCard(page), test.info().outputPath("started.png"));
});
