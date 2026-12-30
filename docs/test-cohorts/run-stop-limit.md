# The budget of the limit on a run's stop

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/helper/stopLimit.test.ts` | real Node processes on Linux, each ended once a stop passes its limit: one held by a write to a FIFO nothing reads, one that ends past such a write with no timer of the system, and four ended 5 s later, one whose exit a thread's read of a FIFO holds and three whose main thread never yields, one of them with no timer of the system and one with no thread | 30 s |
