import { expect, it } from "vitest";
import { firstProcPeer } from "./loopbackCaller";

it("stops the Linux peer scan at the first matching process", async () => {
  const opened: number[] = [];
  const peer = await firstProcPeer([11, 22, 33], new Set(["socket:[42]"]), async (pid) => {
    opened.push(pid);
    return pid === 22 ? ["socket:[42]"] : [];
  });

  expect(peer).toEqual([22]);
  expect(opened).toEqual([11, 22]);
});
