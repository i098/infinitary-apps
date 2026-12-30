# The budget of the limit on a run's stop

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/helper/stopLimit.test.ts` | real Node processes, each ended once a stop passes its limit: one held by a write to a FIFO nothing reads, and one whose exit a thread's read of a FIFO holds and one whose main thread never yields, both ended by a timer of the system 5 s later | 30 s |
