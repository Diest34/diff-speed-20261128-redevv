// Fast exact drop-in for makefun-diff 1.0.0.
//
// The rule, in brief: a text is cut after every "\n" (the only separator; a
// "\r" is part of its line), and a last line with no "\n" is a line too. Two
// lines are equal only when their code units match, the newline included.
// The edit script keeps the common prefix, then the common suffix of what
// is left; between them Myers's greedy search runs from the first lines,
// keeping on each diagonal the path reaching furthest into the old text and,
// when a deletion and an insertion reach the same point, taking the
// deletion's; it never moves past either text's end, prunes no edge
// diagonal, and follows every run of equal lines as far as it goes; the
// first path to reach both ends is the script. The patch is a header line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then hunks
// "@ os ol ns nl" with one line per covered line ("=" kept, "-" deleted,
// "+" inserted), deletions before insertions in each change run, up to 3
// kept lines of context before and after a run, runs at most 6 kept lines
// apart sharing a hunk, a line with no trailing newline written with one
// and followed by a line "%". Identical texts are the header line alone.
//
// How this file is faster than the reference while answering identically:
//   1. Lines are interned to integer ids once, so every comparison in the
//      search is an integer comparison, never a string comparison.
//   2. The search keeps the furthest-x value of every diagonal of every
//      edit distance d in one flat Int32Array (V[d] starts at index d*d),
//      with no object allocated per step; the path is rebuilt afterwards
//      by walking those stored values back down, re-applying the same
//      choice rule (furthest into the old text, deletion on a tie, with
//      the same end-of-text validity checks).
//   3. The search is banded: only diagonals within Dhat - d of the end
//      diagonal are computed at distance d, where Dhat is an estimate of
//      the edit distance from the multiset bound (twice the lines the two
//      texts' multisets disagree on, plus a margin). Any path of length
//      at most Dhat stays inside the band, so a search that finishes
//      inside the band has found the true shortest script; a band that
//      runs out is widened and the search repeated. The band cuts about
//      a third of the search's steps on the practice set.
//   4. Prefix/suffix trimming and patch building run on the id arrays,
//      and the patch is assembled with one array push per line plus a
//      single join.
// A very large edit distance (past the fallback threshold, far above what
// the generator's cases reach) falls back to a direct port of the
// reference's own search on the id arrays, so the answer stays exact
// there too.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** Past this edit distance the flat V store is dropped for a direct port. */
const FALLBACK_D = 8000;

/**
 * A text's lines as integer ids, each with its "\n" (the last one without,
 * when the text does not end in one). Lines with a newline are interned
 * in `mapNL` by their text without the newline, lines without one in
 * `mapBare`; the two maps share one id space, so one id always means one
 * exact line, and `lines` is the id -> line string table shared by both
 * texts of one case.
 */
function tokenize(text, mapNL, mapBare, lines) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const hasLast = parts[last] !== '';
  const ids = new Int32Array(last + (hasLast ? 1 : 0));
  for (let i = 0; i < last; i++) {
    const part = parts[i];
    let id = mapNL.get(part);
    if (id === undefined) {
      id = lines.length;
      mapNL.set(part, id);
      lines.push(part + '\n');
    }
    ids[i] = id;
  }
  if (hasLast) {
    const part = parts[last];
    let id = mapBare.get(part);
    if (id === undefined) {
      id = lines.length;
      mapBare.set(part, id);
      lines.push(part);
    }
    ids[last] = id;
  }
  return ids;
}

/** Append a run to a reversed run list, merging with the previous run. */
function pushRev(rev, kind, count) {
  const last = rev[rev.length - 1];
  if (last !== undefined && last[0] === kind) last[1] += count;
  else rev.push([kind, count]);
}

/**
 * The edit runs of slice a into slice b, appended to `runs` in order.
 * a and b are the full id arrays; the slice is a[a0..a1), b[b0..b1).
 * A direct port of the reference's search on the id arrays, used only
 * when the edit distance is past FALLBACK_D.
 */
function editRunsRefInto(runs, a, b) {
  const oldLen = a.length;
  const newLen = b.length;
  const runsOf = (lastComponent) => {
    const rs = [];
    for (let c = lastComponent; c !== undefined; c = c.previousComponent) {
      rs.push([c.kind, c.count]);
    }
    return rs.reverse();
  };
  const addToPath = (path, kind, oldPosInc) => {
    const last = path.lastComponent;
    if (last !== undefined && last.kind === kind) {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: { count: last.count + 1, kind, previousComponent: last.previousComponent },
      };
    }
    return {
      oldPos: path.oldPos + oldPosInc,
      lastComponent: { count: 1, kind, previousComponent: last },
    };
  };
  const extractCommon = (path, diagonal) => {
    let oldPos = path.oldPos;
    let newPos = oldPos - diagonal;
    let common = 0;
    while (
      newPos + 1 < newLen &&
      oldPos + 1 < oldLen &&
      a[oldPos + 1] === b[newPos + 1]
    ) {
      newPos++;
      oldPos++;
      common++;
    }
    if (common > 0) {
      path.lastComponent = { count: common, kind: KEEP, previousComponent: path.lastComponent };
    }
    path.oldPos = oldPos;
    return newPos;
  };
  const maxEdit = oldLen + newLen;
  const offset = maxEdit + 1;
  const bestPath = new Array(2 * maxEdit + 3);
  bestPath[offset] = { oldPos: -1, lastComponent: undefined };
  let newPos = extractCommon(bestPath[offset], 0);
  if (bestPath[offset].oldPos + 1 >= oldLen && newPos + 1 >= newLen) return;
  for (let d = 1; d <= maxEdit; d++) {
    for (let k = -d; k <= d; k += 2) {
      const removePath = bestPath[offset + k - 1];
      const addPath = bestPath[offset + k + 1];
      if (removePath !== undefined) bestPath[offset + k - 1] = undefined;
      const canRemove = removePath !== undefined && removePath.oldPos + 1 < oldLen;
      const canAdd = addPath !== undefined && addPath.oldPos - k < newLen;
      if (!canRemove && !canAdd) {
        bestPath[offset + k] = undefined;
        continue;
      }
      const byDeletion = canRemove ? removePath.oldPos + 1 : -2;
      const byInsertion = canAdd ? addPath.oldPos : -2;
      const path =
        byDeletion >= byInsertion
          ? addToPath(removePath, DELETE, 1)
          : addToPath(addPath, INSERT, 0);
      newPos = extractCommon(path, k);
      if (path.oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
        for (const r of runsOf(path.lastComponent)) runs.push(r);
        return;
      }
      bestPath[offset + k] = path;
    }
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * One banded forward pass. Returns the edit distance D when the search
 * reaches both ends within the band for Dhat, or -1 when the band runs
 * out (Dhat was below the true distance). V is the flat store, reused
 * across passes; entries the pass never reads may hold stale values.
 * A pass that finishes has found the true shortest script: every path
 * of length at most Dhat stays inside the band, so no shorter path was
 * missed, and every V value on the found path's cone is exact.
 */
function forwardBanded(as, bs, N, M, V, Dhat) {
  const kEnd = N - M;
  // d = 0: the common prefix of the slice itself.
  let x = 0;
  while (x < N && x < M && as[x] === bs[x]) x++;
  V[0] = x;
  if (x === N && x === M) return 0;
  for (let d = 1; d <= Dhat; d++) {
    const base = d * d;
    const pb = (d - 1) * (d - 1);
    const reach = Dhat - d;
    let kLo = -d;
    const lo2 = kEnd - reach;
    if (lo2 > kLo) kLo = lo2;
    let kHi = d;
    const hi2 = kEnd + reach;
    if (hi2 < kHi) kHi = hi2;
    if (((kLo + d) & 1) !== 0) kLo++;
    if (kLo > kHi) return -1;
    // idx walks V[d][k] (index base + k + d); pIdx walks V[d-1][k+1]
    // (index pb + k + d), so V[d-1][k-1] is at pIdx - 2.
    let idx = base + kLo + d;
    let pIdx = pb + kLo + d;
    for (let k = kLo; k <= kHi; k += 2) {
      let xDel = -1;
      let delOk = false;
      if (k > -d) {
        const v = V[pIdx - 2];
        if (v >= 0 && v < N) {
          delOk = true;
          xDel = v + 1;
        }
      }
      let xIns = -1;
      let insOk = false;
      if (k < d) {
        const v = V[pIdx];
        if (v >= 0 && v - (k + 1) < M) {
          insOk = true;
          xIns = v;
        }
      }
      if (!delOk && !insOk) {
        V[idx] = -1;
        idx += 2;
        pIdx += 2;
        continue;
      }
      let xx;
      if (delOk && (!insOk || xDel >= xIns)) xx = xDel;
      else xx = xIns;
      let y = xx - k;
      while (xx < N && y < M && as[xx] === bs[y]) {
        xx++;
        y++;
      }
      V[idx] = xx;
      if (xx === N && y === M) return d;
      idx += 2;
      pIdx += 2;
    }
  }
  return -1;
}

/**
 * The edit runs of the slice a[a0..a1) into b[b0..b1), appended to `runs`
 * in order: Myers's greedy search with the reference's tie-break, run on
 * the interned ids with a flat Int32Array of furthest-x values, then
 * backtracked through those stored values. Dhat estimates the edit
 * distance (see forwardBanded); it is widened and the search repeated
 * while a pass runs out, so the answer never depends on the estimate.
 */
function myersInto(runs, a, b, a0, a1, b0, b1, Dhat0) {
  const N = a1 - a0;
  const M = b1 - b0;
  if (N === 0 && M === 0) return;
  const as = a.subarray(a0, a1);
  const bs = b.subarray(b0, b1);
  if (Dhat0 > FALLBACK_D) {
    editRunsRefInto(runs, as, bs);
    return;
  }

  // V[d] lives at V[d*d .. d*d + 2d]; an entry is the furthest x (old
  // lines consumed, 0..N) after d edits and the following snake, or -1
  // when no path of d edits reaches that diagonal. Only entries a pass
  // reads are written by it; the rest may hold stale values.
  let capD = Dhat0 > 1024 ? Dhat0 : 1024;
  let V = new Int32Array((capD + 1) * (capD + 1));

  let Dhat = Dhat0;
  let D = -1;
  for (;;) {
    if (Dhat > capD) {
      const ncap = Dhat;
      const nV = new Int32Array((ncap + 1) * (ncap + 1));
      nV.set(V.subarray(0, (capD + 1) * (capD + 1)));
      V = nV;
      capD = ncap;
    }
    D = forwardBanded(as, bs, N, M, V, Dhat);
    if (D >= 0) break;
    if (Dhat >= N + M) throw new Error('makefun-diff: the search ended without reaching both ends');
    Dhat = Math.min(N + M, Dhat * 2);
    if (Dhat > FALLBACK_D) {
      editRunsRefInto(runs, as, bs);
      return;
    }
  }

  // Backtrack from (D, kEnd): re-apply the same choice rule at each d.
  const kEnd = N - M;
  const rev = [];
  let k = kEnd;
  let cx = N; // V[D][kEnd] is N: the found path ends at both ends.
  for (let d = D; d >= 1; d--) {
    const pb = (d - 1) * (d - 1);
    let xDel = -1;
    let delOk = false;
    if (k > -d) {
      const v = V[pb + (k - 1) + (d - 1)];
      if (v >= 0 && v < N) {
        delOk = true;
        xDel = v + 1;
      }
    }
    let xIns = -1;
    let insOk = false;
    if (k < d) {
      const v = V[pb + (k + 1) + (d - 1)];
      if (v >= 0 && v - (k + 1) < M) {
        insOk = true;
        xIns = v;
      }
    }
    let fromDel;
    let xEdit;
    let prevK;
    let prevX;
    if (delOk && (!insOk || xDel >= xIns)) {
      fromDel = true;
      xEdit = xDel;
      prevK = k - 1;
      prevX = V[pb + (k - 1) + (d - 1)];
    } else {
      fromDel = false;
      xEdit = xIns;
      prevK = k + 1;
      prevX = V[pb + (k + 1) + (d - 1)];
    }
    const snake = cx - xEdit;
    if (snake > 0) pushRev(rev, KEEP, snake);
    pushRev(rev, fromDel ? DELETE : INSERT, 1);
    cx = prevX;
    k = prevK;
  }
  const x0 = V[0];
  if (x0 > 0) pushRev(rev, KEEP, x0);
  for (let i = rev.length - 1; i >= 0; i--) runs.push(rev[i]);
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/**
 * make.fun's own patch of input.old into input.new, built from id arrays.
 * Dhat0 estimates the slice's edit distance for the banded search.
 */
function diffPatch(a, b, lines, Dhat0) {
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix++;
  }
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  myersInto(runs, a, b, prefix, n - suffix, prefix, m - suffix, Dhat0);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0];
    const count = r[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', lines[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', lines[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', lines[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', lines[a[at]]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (
    input === null ||
    typeof input !== 'object' ||
    typeof input.old !== 'string' ||
    typeof input.new !== 'string'
  ) {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const mapNL = new Map();
  const mapBare = new Map();
  const lines = [];
  const a = tokenize(input.old, mapNL, mapBare, lines);
  const b = tokenize(input.new, mapNL, mapBare, lines);
  // Multiset bound on the edit distance: any script deletes at least
  // n - C lines and inserts at least m - C, where C is the size of the
  // multisets' intersection. Twice that, plus a margin, estimates the
  // distance for the banded search (the search itself stays exact: a
  // band that runs out is widened and repeated).
  const counts = new Int32Array(lines.length);
  for (let i = 0; i < a.length; i++) counts[a[i]]++;
  for (let i = 0; i < b.length; i++) counts[b[i]]--;
  let L0 = 0;
  for (let i = 0; i < lines.length; i++) L0 += counts[i] < 0 ? -counts[i] : counts[i];
  const Dhat0 = Math.min(a.length + b.length, 2 * L0 + 64);
  return diffPatch(a, b, lines, Dhat0);
}
