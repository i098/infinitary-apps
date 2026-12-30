import { expect, it } from "vitest";
import { callerReadingFromPeers, procPeerPids } from "./loopbackCaller";
import type { ProcessReading } from "./processResources";

const processRow = (pid: number, parent: number): ProcessReading => ({
  pid,
  parent,
  group: pid,
  started: `${pid}`,
  residentBytes: 0,
});

it("checks every Linux socket holder before deciding crew ownership", async () => {
  const opened: number[] = [];
  const peers = await procPeerPids([11, 22, 33], new Set(["socket:[42]"]), async (pid) => {
    opened.push(pid);
    return pid === 11 || pid === 22 ? ["socket:[42]"] : [];
  });

  expect(peers).toEqual([11, 22]);
  expect(opened).toEqual([11, 22, 33]);
  expect(callerReadingFromPeers(peers, [processRow(11, 0), processRow(22, 100)], 100)).toEqual({
    status: "checked",
    crew: true,
  });
});
