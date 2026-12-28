# The wait command

`infinitary-wait-axi` waits in the crewmate's own shell until an HTTP(S) URL answers (`--url <url>`) or a file exists (`--file <path>`),
bounded by `--timeout <seconds>` (1 to 86400 seconds) and optional `--interval <seconds>` (default 1,
up to 60).
Its launcher dispatches directly to `resources/axi-bin/infinitary-wait-run` in Bash without crossing the task channel,
so it passes through the action gate,
sandboxes,
and containers like any other shell command.
It stays out of `APP_TOOL_COMMANDS`, and `crewCommandTool.ts` refuses it inside `outsideSandbox` and `outsideContainer` (including `--help` and `-h`).
It exits 0 when the condition holds, 124 on timeout, 2 on invalid arguments (including `--command`), and 127 when `curl` is unavailable for `--url`.
URL checks invoke `curl` with `-q -g -fs` and cap `--max-time` at the remaining time left.
Background `infinitary-wait-axi` jobs wake the crewmate on exit and skip the idle check-back question in `IdleTimedWaits.askAboutJob`.
