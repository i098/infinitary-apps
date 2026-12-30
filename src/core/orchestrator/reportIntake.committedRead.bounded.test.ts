import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
  intentOf,
  type SetupExtras,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { internalUploadAsked, noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import type { ReportDeclaration } from "../tasks/taskTurns";
import { seedProject } from "../workspace/seedProject";
import { earlierPassText, proofUnreadText, VERSION_UNREAD_WORDS } from "./reportWakes";

fakeCrewTimersEachTest();

const HEADS = [
  "1111111111111111111111111111111111111111",
  "2222222222222222222222222222222222222222",
  "3333333333333333333333333333333333333333",
];
const RECEIPT_WITHIN_MS = 5_000;
const SORT_WITHIN_MS = 60_000;

type Outcome = "own commits" | "no commits" | "git failed";
const OUTCOMES: Outcome[] = ["own commits", "no commits", "git failed"];

const ordersOf = (items: number[]): number[][] =>
  items.length === 0
    ? [[]]
    : items.flatMap((item) =>
        ordersOf(items.filter((other) => other !== item)).map((rest) => [item, ...rest]),
      );
const outcomesOf = (length: number): Outcome[][] =>
  length === 0
    ? [[]]
    : outcomesOf(length - 1).flatMap((rest) => OUTCOMES.map((outcome) => [...rest, outcome]));

const committedAt = (head: string) =>
  `waiting for its Careful review: committed at ${head.slice(0, 7)}, no review open and no pass covering it`;

async function carefulBuilder(extras: SetupExtras = {}, crewmate = fakeCrewmate()) {
  const h = setup(crewmate, extras);
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-committed-read-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the meter test",
    intent: intentOf("fix the meter test"),
    repoId: "meterlab",
    shape: { rigor_ask: "reviewed" },
  });
  await tick();

  const reads: ReturnType<typeof deferred<{ dirty: boolean; unlandedCommits: number }>>[] = [];
  const holdReads = () =>
    vi.mocked(h.workspace.taskWorkStatus).mockImplementation(() => {
      const read = deferred<{ dirty: boolean; unlandedCommits: number }>();
      reads.push(read);
      return read.promise;
    });
  const endRead = async (index: number, outcome: Outcome, head = HEADS[index]) => {
    const read = reads[index];
    if (!read) throw new Error(`No report started read ${index}`);
    vi.mocked(h.workspace.branchHead).mockResolvedValue(head ?? "");
    if (outcome === "git failed") read.reject(new Error("git status was killed"));
    else read.resolve({ dirty: false, unlandedCommits: outcome === "own commits" ? 1 : 0 });
    await vi.advanceTimersByTimeAsync(0);
  };
  const report = (text: string, declared: ReportDeclaration = {}) => {
    const onReport = h.specs.at(-1)?.onReport;
    if (!onReport) throw new Error("Missing production report callback");
    const call = { receipt: undefined as string | undefined };
    void Promise.resolve(onReport(text, undefined, declared)).then((receipt) => {
      call.receipt = receipt;
    });
    return call;
  };
  const steer = () => h.supervisor.steer.steerCrewmate(taskId, "Say where the fix stands.");
  const turnStarts = (turn: number) =>
    vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(turn));
  const nextTurn = async () => {
    const turns = crewmate.promptCalls.length;
    await steer();
    await turnStarts(turns + 1);
  };
  const secondReportOutlastsTheLimit = async (declared?: ReportDeclaration) => {
    holdReads();
    report("The first fix is committed.");
    await endRead(0, "own commits");
    await endTurn(crewmate, taskId);
    await nextTurn();
    report("The second fix is committed.", declared);
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await endTurn(crewmate, taskId);
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS);
  };
  const openReview = () =>
    seedTask(h.tasks, {
      id: "review-1",
      title: "Review the meter fix",
      status: "running",
      parentId: taskId,
      shape: { kind: "review", kind_source: "host:review" },
      createdAt: Date.now(),
    });
  return {
    h,
    taskId,
    secondReportOutlastsTheLimit,
    openReview,
    holdReads,
    endRead,
    report,
    steer,
    turnStarts,
    nextTurn,
    setRigor: (rigor: "standard" | "reviewed") =>
      h.tasks.updateFields(taskId, { policies: { rigor } }, "captain"),
    endTurn: (closing?: string) => endTurn(crewmate, taskId, closing),
    status: () => h.supervisor.facts.crewStatus(taskId)[0]?.review,
    sorts: () => h.sorts.filter((sort) => sort.taskId === taskId),
    wakes: () => h.ops.filter((line) => line.includes(`reported on task ${taskId}`)),
  };
}

describe("the version a Careful report reads", () => {
  const orders = [1, 2, 3].flatMap((count) =>
    ordersOf(HEADS.slice(0, count).map((_, index) => index)),
  );

  it.each(orders.map((order) => ({ order, ends: order.map((index) => index + 1).join(", ") })))(
    "is the newest report's, whatever each read finds, when the reads end in the order $ends",
    async ({ order }) => {
      const newest = order.length - 1;
      for (const outcomes of outcomesOf(order.length)) {
        const label = outcomes.join(", ");
        const b = await carefulBuilder();
        b.holdReads();
        for (const index of order.keys()) {
          const call = b.report(`Report ${index + 1}: the meter test passes.`);
          await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
          expect(call.receipt, label).toContain("Reported.");
        }
        const newestStatus =
          outcomes[newest] === "own commits" ? committedAt(HEADS[newest] ?? "") : undefined;
        let newestEnded = false;
        for (const index of order) {
          await b.endRead(index, outcomes[index] ?? "no commits");
          newestEnded ||= index === newest;
          expect(b.status(), label).toBe(newestEnded ? newestStatus : undefined);
        }
      }
    },
  );

  it("holds the receipt no longer than 5 seconds", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    const call = b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS - 1);
    expect(call.receipt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(call.receipt).toContain("Reported.");
  });

  it("answers at once and leaves no timer when the read is quick", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    const timers = vi.getTimerCount();
    const call = b.report("The fix is committed.");
    await b.endRead(0, "own commits");
    expect(call.receipt).toContain("Reported.");
    expect(vi.getTimerCount()).toBe(timers);
    expect(b.status()).toBe(committedAt(HEADS[0] ?? ""));
  });

  it("wakes the first mate for its review when it is read after the turn ended", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    expect(b.sorts()).toEqual([]);
    await b.endRead(0, "own commits");
    expect(b.sorts()).toMatchObject([{ rule: "careful-unreviewed", verdict: "captain" }]);
    expect(b.wakes().at(-1)).toContain(HEADS[0]?.slice(0, 7));
  });

  it("sorts an older report before a newer one and asks for one review, of the newer version", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("Nothing is committed yet.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    await b.nextTurn();
    expect(b.sorts()).toEqual([]);
    b.report("The second fix is committed.");
    await vi.advanceTimersByTimeAsync(0);
    expect(b.sorts()).toMatchObject([{ rule: "still-moving" }]);
    await b.endRead(1, "own commits");
    await b.endTurn();
    await b.endRead(0, "own commits");
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS);
    expect(b.sorts()).toMatchObject([{ rule: "still-moving" }, { rule: "careful-unreviewed" }]);
    expect(b.wakes()).toHaveLength(1);
    expect(b.wakes()[0]).toContain("The second fix is committed.");
    expect(b.wakes()[0]).toContain(HEADS[1]?.slice(0, 7));
    expect(b.status()).toBe(committedAt(HEADS[1] ?? ""));
  });

  it("never calls a crewmate stopped that took guidance queued at the turn's end", async () => {
    const b = await carefulBuilder({}, fakeQueuedSteerCrewmate());
    b.holdReads();
    b.report("Nothing is committed yet.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.steer();
    await b.endTurn();
    await b.turnStarts(2);
    await b.endRead(0, "no commits");
    expect(b.sorts()).toMatchObject([{ rule: "still-moving" }]);
    expect(b.wakes()).toEqual([]);
  });

  it("never calls a crewmate stopped that was steered while the sort waited", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("Nothing is committed yet.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    await b.nextTurn();
    await b.endRead(0, "no commits");
    expect(b.sorts()).toMatchObject([{ rule: "still-moving" }]);
    expect(b.wakes()).toEqual([]);
  });

  it("sorts on a job that ran at the turn's end and ended while the sort waited", async () => {
    let running = true;
    const b = await carefulBuilder({ hasRunningJobs: () => running });
    b.holdReads();
    b.report("The build runs.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    running = false;
    await b.endRead(0, "no commits");
    expect(b.sorts()).toMatchObject([{ rule: "still-moving" }]);
    expect(b.wakes()).toEqual([]);
  });

  it("wakes with the report's own words when a later turn ended while the sort waited", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    await b.nextTurn();
    await b.endTurn("It stands as I reported.");
    await b.endRead(0, "own commits");
    expect(b.wakes()).toHaveLength(2);
    expect(b.wakes()[0]).toContain("The fix is committed.");
    expect(b.wakes()[1]).toContain("It stands as I reported.");
  });

  it("asks for no review that was opened while the sort waited", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    b.openReview();
    expect(b.sorts()).toEqual([]);
    await b.endRead(0, "own commits");
    await vi.waitFor(() => expect(b.sorts()).toMatchObject([{ rule: "stopped" }]));
  });

  it("names no earlier pass once the read carried it to the reported version", async () => {
    const b = await carefulBuilder();
    seedDelivery(b.h.tasks, b.taskId, {
      reviewVerdict: "pass",
      reviewSha: HEADS[1],
      reviewChange: "a".repeat(64),
      reviewedAt: Date.now(),
      headSha: HEADS[0],
    });
    b.holdReads();
    b.report("The fix is rebased.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    expect(b.sorts()).toEqual([]);
    await b.endRead(0, "own commits");
    await vi.waitFor(() => expect(b.sorts()).toMatchObject([{ rule: "stopped" }]));
    expect(b.wakes()).toHaveLength(1);
    expect(b.wakes()[0]).not.toContain(
      earlierPassText({ read: HEADS[1] ?? "", offered: HEADS[0] ?? "" }),
    );
  });

  it("never holds a report's sort past 60 seconds", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS - 1_000);
    expect(b.sorts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(b.sorts()).toHaveLength(1);
  });

  it("says a version unread after 60 seconds is unread, then asks for its review once it is read", async () => {
    const b = await carefulBuilder();
    await b.secondReportOutlastsTheLimit();
    expect(b.sorts()).toMatchObject([{ rule: "careful-unreviewed" }, { rule: "stopped" }]);
    expect(b.wakes()).toHaveLength(2);
    expect(b.wakes()[1]).toContain("The second fix is committed.");
    expect(b.wakes()[1]).toContain(VERSION_UNREAD_WORDS);
    expect(b.wakes()[1]).not.toContain(HEADS[0]?.slice(0, 7));
    expect(b.status()).toBeUndefined();

    await b.endRead(1, "own commits");
    expect(b.sorts()).toHaveLength(3);
    expect(b.sorts()[2]).toMatchObject({ rule: "careful-unreviewed", verdict: "captain" });
    expect(b.wakes()).toHaveLength(3);
    expect(b.wakes()[2]).toContain("The second fix is committed.");
    expect(b.wakes()[2]).toContain(HEADS[1]?.slice(0, 7));
    expect(b.wakes()[2]).not.toContain(VERSION_UNREAD_WORDS);
    expect(b.status()).toBe(committedAt(HEADS[1] ?? ""));
  });

  const first = HEADS[0] ?? "";
  it.each([
    ["a review passed the version before it", () => ({})],
    [
      "an exact effect waits at the version before it",
      () => ({ validationHead: first, liveValidation: internalUploadAsked(first, Date.now()) }),
    ],
  ])("asks for the late version's review when %s", async (_when, asked) => {
    const b = await carefulBuilder();
    seedDelivery(b.h.tasks, b.taskId, {
      reviewVerdict: "pass",
      reviewSha: first,
      reviewedAt: Date.now() - 1_000,
      headSha: first,
      ...asked(),
    });
    vi.mocked(b.h.workspace.reviewChangeReading).mockImplementation(async (_repo, head) =>
      (head === first ? "a" : "b").repeat(64),
    );
    await b.secondReportOutlastsTheLimit();
    expect(b.sorts().at(-1)).toMatchObject({ rule: "stopped" });
    expect(b.wakes().at(-1)).toContain(VERSION_UNREAD_WORDS);
    expect(b.wakes().at(-1)).not.toContain(first.slice(0, 7));
    await b.endRead(1, "own commits");
    await vi.waitFor(() => expect(b.sorts().at(-1)).toMatchObject({ rule: "careful-unreviewed" }));
    expect(b.wakes().at(-1)).toContain(HEADS[1]?.slice(0, 7));
  });

  const second = HEADS[1] ?? "";
  it.each([
    ["no second time when its wake asked for that review to read its proof", second, second, 2],
    ["when its wake asked only for an earlier version's, to read its proof", first, second, 3],
    ["when only an earlier report's wake asked for it", undefined, first, 3],
  ])("asks for a late version's review %s", async (_when, proofAt, late, wakes) => {
    const b = await carefulBuilder();
    if (proofAt)
      seedDelivery(b.h.tasks, b.taskId, {
        validationHead: proofAt,
        liveValidation: { ...noSurfaceProof(proofAt), reviews: [] },
      });
    await b.secondReportOutlastsTheLimit();
    expect(b.wakes()).toHaveLength(2);
    expect(b.wakes()[1]).toContain(VERSION_UNREAD_WORDS);
    if (proofAt) expect(b.wakes()[1]).toContain(proofUnreadText({ run: 1, head: proofAt }));
    await b.endRead(1, "own commits", late);
    await vi.waitFor(() => expect(b.status()).toBe(committedAt(late)));
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS);
    expect(b.wakes()).toHaveLength(wakes);
    expect(b.wakes().at(-1)).toContain(late.slice(0, 7));
  });

  it("asks once for a late version that two ended turns waited for", async () => {
    const b = await carefulBuilder();
    await b.secondReportOutlastsTheLimit();
    await b.nextTurn();
    await b.endTurn("It stands as I reported.");
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS);
    expect(b.wakes()).toHaveLength(3);
    await b.endRead(1, "own commits");
    expect(b.wakes()).toHaveLength(4);
    expect(b.wakes()[3]).toContain("It stands as I reported.");
    expect(b.wakes()[3]).toContain(HEADS[1]?.slice(0, 7));
  });

  type Builder = Awaited<ReturnType<typeof carefulBuilder>>;
  it.each<[string, (b: Builder) => unknown, Outcome]>([
    ["the late read finds no commits", () => {}, "no commits"],
    ["git fails in the end", () => {}, "git failed"],
    ["a review opened meanwhile", (b) => b.openReview(), "own commits"],
    ["a newer report counted", (b) => b.report("The third fix is committed."), "own commits"],
    [
      "the task closed",
      (b) =>
        b.h.tasks.close(b.taskId, { status: "dropped", reason: "cancelled", actor: "captain" }),
      "own commits",
    ],
  ])("sorts a report no second time when %s", async (_when, meanwhile, outcome) => {
    const b = await carefulBuilder();
    await b.secondReportOutlastsTheLimit();
    await meanwhile(b);
    await b.endRead(1, outcome);
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS);
    expect(b.sorts()).toHaveLength(2);
  });

  it("asks for no review of a late version whose report named a check-back", async () => {
    const b = await carefulBuilder();
    await b.secondReportOutlastsTheLimit({
      checkBack: { minutes: 20, waitingFor: "the meter suite" },
    });
    expect(b.sorts()).toHaveLength(2);
    await b.endRead(1, "own commits");
    expect(b.sorts()).toHaveLength(2);
  });

  it("stays cleared when an older read ends after a report made while the task was not Careful", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    b.setRigor("standard");
    b.report("The fix needs no review.");
    b.setRigor("reviewed");
    await b.endRead(0, "own commits");
    expect(b.status()).toBeUndefined();
  });

  it("sorts nothing for a task closed while the read ran", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    b.h.tasks.close(b.taskId, { status: "dropped", reason: "cancelled", actor: "captain" });
    await b.endRead(0, "own commits");
    expect(b.sorts()).toEqual([]);
  });
});
