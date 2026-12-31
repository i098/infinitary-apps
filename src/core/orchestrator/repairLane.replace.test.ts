import { expect, it } from "vitest";
import { type ConversationLane, type ConversationLevel, laneOnReplace } from "./repairLane";

const held: ConversationLevel = {
  model: { provider: "fm-custom-0123456789abcdef", id: "dawn-2" },
  thinkingLevel: "high",
};
const moved: ConversationLevel = {
  model: { provider: "fm-custom-0123456789abcdef", id: "dusk-2" },
  thinkingLevel: "medium",
};

const other: ConversationLevel = {
  model: { provider: "openai-codex", id: "terra" },
  thinkingLevel: "low",
};

function lanes(): ConversationLane[] {
  const tokens = ["a", "b", "c"];
  const slots = tokens.flatMap((token) => [{ token }, { token, level: held }]);
  return slots.flatMap((builder) =>
    [undefined, ...slots].flatMap((repair) =>
      [undefined, other].flatMap((next) =>
        ([undefined, "builder", "repair"] as const).map((lastWorked) => ({
          builder,
          ...(repair ? { repair } : {}),
          ...(next ? { next } : {}),
          ...(lastWorked ? { lastWorked } : {}),
        })),
      ),
    ),
  );
}

it("#2664: records a same-conversation reopen's level on that conversation and nothing else", () => {
  for (const lane of lanes()) {
    const { next: _served, ...kept } = lane;
    const role = lane.repair?.token === "a" ? "repair" : "builder";
    const slot = kept[role];
    const expected = slot?.token === "a" ? { ...kept, [role]: { ...slot, level: moved } } : kept;
    expect(laneOnReplace(lane, "a", { token: "a", level: moved }), JSON.stringify(lane)).toEqual(
      expected,
    );
    expect(laneOnReplace(lane, "a", { token: "a" }), JSON.stringify(lane)).toEqual(kept);
  }
});
