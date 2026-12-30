import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedProject } from "../workspace/seedProject";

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

async function carefulBuilder() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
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
  const endRead = async (index: number, outcome: Outcome) => {
    const read = reads[index];
    if (!read) throw new Error(`No report started read ${index}`);
    vi.mocked(h.workspace.branchHead).mockResolvedValue(HEADS[index] ?? "");
    if (outcome === "git failed") read.reject(new Error("git status was killed"));
    else read.resolve({ dirty: false, unlandedCommits: outcome === "own commits" ? 1 : 0 });
    await vi.advanceTimersByTimeAsync(0);
  };
  const report = (text: string) => {
    const onReport = h.specs.at(-1)?.onReport;
    if (!onReport) throw new Error("Missing production report callback");
    const call = { receipt: undefined as string | undefined };
    void Promise.resolve(onReport(text, undefined, {})).then((receipt) => {
      call.receipt = receipt;
    });
    return call;
  };
  const nextTurn = async () => {
    const turns = crewmate.promptCalls.length;
    await h.supervisor.steer.steerCrewmate(taskId, "Say where the fix stands.");
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(turns + 1));
  };
  return {
    h,
    taskId,
    holdReads,
    endRead,
    report,
    nextTurn,
    setRigor: (rigor: "standard" | "reviewed") =>
      h.tasks.updateFields(taskId, { policies: { rigor } }, "captain"),
    endTurn: () => endTurn(crewmate, taskId),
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

  it("is the newer report's when a second turn reports before the first read ends", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The first fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    await b.nextTurn();
    b.report("The second fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endRead(0, "own commits");
    expect(b.sorts()).toEqual([]);
    await b.endTurn();
    await b.endRead(1, "own commits");
    expect(b.sorts().at(-1)).toMatchObject({ rule: "careful-unreviewed" });
    for (const wake of b.wakes()) expect(wake).not.toContain(HEADS[0]?.slice(0, 7));
    expect(b.status()).toBe(committedAt(HEADS[1] ?? ""));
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

  it("sorts on the version saved earlier when the read outlasts 60 seconds, then keeps the late one", async () => {
    const b = await carefulBuilder();
    b.holdReads();
    b.report("The first fix is committed.");
    await b.endRead(0, "own commits");
    await b.endTurn();
    const sortsBefore = b.sorts().length;
    await b.nextTurn();
    b.report("The second fix is committed.");
    await vi.advanceTimersByTimeAsync(RECEIPT_WITHIN_MS);
    await b.endTurn();
    await vi.advanceTimersByTimeAsync(SORT_WITHIN_MS);
    expect(b.sorts()).toHaveLength(sortsBefore + 1);
    expect(b.wakes().at(-1)).toContain(HEADS[0]?.slice(0, 7));
    expect(b.status()).toBe(committedAt(HEADS[0] ?? ""));
    await b.endRead(1, "own commits");
    expect(b.status()).toBe(committedAt(HEADS[1] ?? ""));
    expect(b.sorts()).toHaveLength(sortsBefore + 1);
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
