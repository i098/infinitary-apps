# The budget of the program file tests

This row belongs to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/programFile.test.ts` | a `mkfifo` pipe swapped for a regular file, and `digestFile` on files up to 16 MB | 5 s default |
