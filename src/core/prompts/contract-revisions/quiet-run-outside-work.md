# A quiet run's wake says what it does not count

Outside issue #1905, part 2: a heavy run whose work happened in a container got the `heavy-run-quiet` wake while the container was busy, because the line measures only the run's own process group and the wake did not say so.
A crewmate could end a working run on it.

What a crewmate is now told, one sentence before the two ways on:

- Added: "The app counts only programs in the run's own process group, not work it waits on elsewhere, such as in a container or a simulator, so check that work first."

Every other word of the wake stands, and when it comes is unchanged.
Home: the wake's words, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts`.
The first mate's prompt, tools and wakes are unchanged, so its fixed context does not grow.
