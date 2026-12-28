export const WAIT_COMMAND = "infinitary-wait-axi";

export const WAIT_MAX_TIMEOUT_SECONDS = 86_400;

export function runsWaitCommand(commandLine: string): boolean {
  const first = commandLine.trim().split(/\s+/, 1)[0] ?? "";
  const base = first.slice(Math.max(first.lastIndexOf("/"), first.lastIndexOf("\\")) + 1);
  return base === WAIT_COMMAND || base === `${WAIT_COMMAND}.cmd`;
}
