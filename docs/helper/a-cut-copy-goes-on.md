# A cut copy goes on

A task's work comes home from the computer it runs on as a git bundle, read in pieces of `PLACED_COPY_CHUNK_BYTES` (`docs/helper.md`, "Its working copies").
A link that drops partway costs only the piece it cut: the next try reads on from there while that computer offers the same bundle.

- **What that computer offers.**
  Asked again for the same ref at the same commit, it answers the bundle it wrote before (`bundleRef`, `src/core/workspace/bundles.ts`).
  Git writes other bytes each time it packs on several threads, so a bundle made again would be another one.
  A note beside the bundle names its ref, commit, digest and the commits it leaves out.
  A new bundle is made when the ref or commit differs, the home lacks a commit it leaves out, or its bytes no longer have that digest.
- **What the home keeps.**
  The pieces that arrived stay in the task's `move` folder, in a file named after the bundle's SHA-256 (`PlacedCopies.take`).
  Offered another bundle, the home removes them and starts at zero.
  A piece that does not fit, a bundle that fails its check and the working copy's retirement remove them too.
- **What starts at zero.**
  A move's pack is packed anew at each attempt, so a cut move sends it whole again.
