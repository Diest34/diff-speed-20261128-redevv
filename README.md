# Diff Speed — faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Diest34/diff-speed-20261128-redevv/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Diest34/diff-speed-20261128-redevv/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0 that answers exactly as the
reference does on every case: the same patch, byte for byte, in much less
CPU time.

- **Bounty:** https://make.fun/bounty/diff-speed-01-run-20261126
- **Referral code:** `y12bs3e6`

## The entry

`solve.js` (Node 22, no dependencies) exports `run(input)`, which returns
makefun-diff's patch of `{ old, new }` as one string. `main.ts` is the
harness driver: it reads every case from `/input/cases.json`, answers each
one alone with `run`, and writes `/output/answers.json`.

## How it is faster

1. **Lines are interned to integer ids once**, so every comparison inside
   the search is an integer comparison, never a string comparison.
2. **Myers's greedy search keeps the furthest-x value of every diagonal
   of every edit distance in one flat `Int32Array`** (`V[d]` starts at
   index `d*d`), with no object allocated per step; the edit script is
   rebuilt afterwards by walking those stored values back down,
   re-applying the same choice rule — furthest into the old text, the
   deletion when a deletion and an insertion reach the same point, never
   past either text's end, no edge diagonal pruned.
3. **Prefix/suffix trimming and patch building run on the id arrays**,
   and the patch is assembled with one array push per line plus a single
   join.

The tie-break matters: jsdiff takes the insertion when both reach one
point, makefun-diff takes the deletion, and the two scripts differ. This
entry follows makefun-diff's rule exactly, so its answers match the
reference on the practice set and on every synthetic case tested,
including empty texts, a single line with no trailing newline, `\r`
inside lines, identical texts, wholly different texts, and duplicated
lines.

## Test

```sh
node test.mjs
```

`test.mjs` compares `solve.js` against the reference on all 4 practice
cases and on synthetic edge cases, and times both on the practice set.
