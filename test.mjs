// Local test: solve.js vs the makefun-diff 1.0.0 reference, plus timing.
// Usage: node test.mjs [kit-dir]
//   kit-dir defaults to the unpacked kit this entry was built from.
// Compares on all 4 practice cases and on synthetic edge cases, then
// times both implementations on the practice set.
import { readFileSync } from 'node:fs';
import { run } from './solve.js';

const kitDir =
  process.argv[2] ??
  '/home/hatch/workspace/makefun/diff-speed-20261128-kit/diff-speed-01-run-20261126-kit';
const { diffPatch: ref } = await import(kitDir + '/baselines/makefun-diff/vendor/makefun-diff/index.js');

let pass = 0;
let fail = 0;
const failures = [];
function check(name, input) {
  let got;
  let want;
  try {
    got = run(input);
  } catch (e) {
    fail++;
    failures.push(`${name}: solve.js threw ${e}`);
    return;
  }
  try {
    want = ref(input);
  } catch (e) {
    fail++;
    failures.push(`${name}: reference threw ${e}`);
    return;
  }
  if (got === want) pass++;
  else {
    fail++;
    failures.push(
      `${name}: MISMATCH\n--- got ---\n${String(got).slice(0, 800)}\n--- want ---\n${String(want).slice(0, 800)}`,
    );
  }
}

// Deterministic RNG for synthetic cases.
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(0xd1ff5eed);

// --- Practice set -------------------------------------------------------
const cases = JSON.parse(readFileSync(kitDir + '/practice/input/cases.json', 'utf8'));
const expected = JSON.parse(readFileSync(kitDir + '/practice/reference/expected.json', 'utf8'));
const expectedById = new Map(expected.cases.map((c) => [c.id, c.output]));
for (const c of cases) {
  check(`practice/${c.id}`, c.input);
  const got = run(c.input);
  if (got !== expectedById.get(c.id)) {
    fail++;
    failures.push(`practice/${c.id}: differs from kit expected.json`);
  } else pass++;
}

// --- Hand-written edge cases --------------------------------------------
const edges = [
  ['empty/empty', { old: '', new: '' }],
  ['empty/one-line', { old: '', new: 'a\n' }],
  ['one-line/empty', { old: 'a\n', new: '' }],
  ['one-line-no-nl/identical', { old: 'a', new: 'a' }],
  ['one-line-no-nl/different', { old: 'a', new: 'b' }],
  ['nl-vs-no-nl', { old: 'a\n', new: 'a' }],
  ['no-nl-vs-nl', { old: 'a', new: 'a\n' }],
  ['identical-multiline', { old: 'x\ny\nz\n', new: 'x\ny\nz\n' }],
  ['identical-no-trailing-nl', { old: 'x\ny\nz', new: 'x\ny\nz' }],
  ['single-nl', { old: '\n', new: '\n' }],
  ['single-nl-vs-empty', { old: '\n', new: '' }],
  ['empty-line-vs-none', { old: '\n', new: 'x' }],
  ['cr-in-line', { old: 'a\rb\nc\n', new: 'a\rb\nd\n' }],
  ['crlf', { old: 'a\r\nb\r\n', new: 'a\r\nc\r\n' }],
  ['crlf-loses-cr', { old: 'a\r\nb\r\n', new: 'a\nb\r\n' }],
  ['crlf-vs-lf', { old: 'a\r\nb\r\n', new: 'a\nb\n' }],
  ['blank-lines', { old: '\n\n\n', new: '\n\n' }],
  ['all-different-small', { old: 'a\nb\nc\nd\n', new: 'w\nx\ny\nz\n' }],
  ['duplicates', { old: 'x\nx\nx\ny\nx\n', new: 'x\nx\ny\nx\nx\n' }],
  ['swap-adjacent', { old: 'a\nb\nc\nd\n', new: 'a\nc\nb\nd\n' }],
  ['moved-block', { old: '1\n2\n3\n4\n5\n6\n', new: '4\n5\n6\n1\n2\n3\n' }],
  ['repeated-run-grow', { old: '}\n}\n}\n}\n', new: '}\n}\n}\n}\n}\n}\n' }],
  ['repeated-run-shrink', { old: '}\n}\n}\n}\n}\n}\n', new: '}\n}\n}\n' }],
  ['insert-at-start', { old: 'b\nc\n', new: 'a\nb\nc\n' }],
  ['delete-at-end', { old: 'a\nb\nc\n', new: 'a\nb\n' }],
  ['change-middle-no-nl', { old: 'a\nb\nc', new: 'a\nX\nc' }],
  ['long-common-prefix', { old: 'same\n'.repeat(50) + 'old\n', new: 'same\n'.repeat(50) + 'new\n' }],
  ['long-common-suffix', { old: 'old\n' + 'same\n'.repeat(50), new: 'new\n' + 'same\n'.repeat(50) }],
];
for (const [name, input] of edges) check(`edge/${name}`, input);

// --- Random small texts (tiny alphabet stresses the tie-break) -----------
const alphabet = ['a\n', 'b\n', '}\n', '\n', 'x y\n'];
function randomText(n, bare) {
  let s = '';
  for (let i = 0; i < n; i++) s += alphabet[Math.floor(rng() * alphabet.length)];
  if (bare && s.endsWith('\n')) s = s.slice(0, -1);
  return s;
}
for (let t = 0; t < 300; t++) {
  const n = 1 + Math.floor(rng() * 40);
  const m = 1 + Math.floor(rng() * 40);
  check(`rand-small/${t}`, {
    old: randomText(n, rng() < 0.3),
    new: randomText(m, rng() < 0.3),
  });
}
// Random texts with edits applied (near-identical pairs, like the generator).
function mutate(text) {
  const lines = text.split('\n');
  const out = [];
  for (const ln of lines) {
    const r = rng();
    if (r < 0.05) continue; // delete
    if (r < 0.1) out.push(alphabet[Math.floor(rng() * alphabet.length)].replace('\n', '')); // replace
    out.push(ln);
    if (r < 0.15) out.push(alphabet[Math.floor(rng() * alphabet.length)].replace('\n', '')); // insert
  }
  let s = out.join('\n');
  return s;
}
for (let t = 0; t < 120; t++) {
  const base = randomText(30 + Math.floor(rng() * 70), false);
  check(`rand-mut/${t}`, { old: base, new: mutate(base) });
}
// Larger random cases (a few hundred lines, all different / duplicated).
for (let t = 0; t < 20; t++) {
  const n = 200 + Math.floor(rng() * 300);
  check(`rand-big/${t}`, {
    old: randomText(n, rng() < 0.5),
    new: randomText(n, rng() < 0.5),
  });
}
for (let t = 0; t < 10; t++) {
  const base = randomText(400 + Math.floor(rng() * 200), false);
  check(`rand-big-mut/${t}`, { old: base, new: mutate(base) });
}

console.log(`compare: ${pass} pass, ${fail} fail`);
for (const f of failures.slice(0, 5)) console.log(f);
if (fail > 0) process.exit(1);

// --- Timing on the practice set ------------------------------------------
function timeIt(fn, rounds) {
  const times = [];
  for (let r = 0; r < rounds; r++) {
    const t0 = process.hrtime.bigint();
    for (const c of cases) fn(c.input);
    const t1 = process.hrtime.bigint();
    times.push(Number(t1 - t0) / 1e6);
  }
  return times;
}
const mine = timeIt(run, 5);
const base = timeIt(ref, 3);
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
console.log(`timing (practice set, 4 cases): mine ${mine.map((v) => v.toFixed(0)).join(', ')} ms (avg ${avg(mine).toFixed(0)})`);
console.log(`timing (practice set, 4 cases): baseline ${base.map((v) => v.toFixed(0)).join(', ')} ms (avg ${avg(base).toFixed(0)})`);
console.log(`speedup: ${(avg(base) / avg(mine)).toFixed(2)}x`);
