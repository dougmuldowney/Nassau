// Runs the real script out of index.html with just enough of a page to load it,
// then checks the bets against rounds worked out by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

function loadApp(saved = {}) {
  const node = () => ({
    style: {}, dataset: {}, classList: { add() {}, toggle() {} },
    appendChild: (c) => c, addEventListener() {}, setAttribute() {},
    replaceWith() {}, querySelector: node, scrollIntoView() {}
  });
  const store = new Map(Object.entries(saved));
  const ctx = vm.createContext({
    document: { createElement: node, getElementById: node, body: node(), addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} },
    navigator: {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    Option: function () { return node(); },
    fetch: () => Promise.reject(new Error("no network")),
    console, setTimeout
  });
  vm.runInContext(script, ctx);
  return (code) => vm.runInContext(code, ctx);
}

// One letter per hole: A wins, B wins, H halved, - not played.
function play(results, setup = "") {
  const run = loadApp();
  run(setup);
  [...results].forEach((r, i) => {
    const s = { A: [3, 4], B: [4, 3], H: [4, 4], "-": [null, null] }[r];
    run(`state.holes[${i}].scores = ${JSON.stringify(s)}`);
  });
  return run;
}
const bets = (run) =>
  JSON.parse(run(`JSON.stringify(settleAll().lines.map(l =>
    [l.label.replace('\\u2013','-'), l.thread.diff, l.result ? l.result.a : null]))`));

test("a bet is pressed once, and the press can be pressed", () => {
  // Two up after 2, back to one, two up again: still only one press on the front.
  assert.deepEqual(bets(play("AABAHHHHH" + "HHHHHHHHH")), [
    ["Front 9", 2, 5], ["Press 3-9", 0, 0], ["Back 9", 0, 0], ["Overall 18", 2, 5]
  ]);
  assert.deepEqual(bets(play("AAAAHHHHH" + "HHHHHHHHH")).slice(0, 3), [
    ["Front 9", 4, 5], ["Press 3-9", 2, 5], ["Press 5-9", 0, 0]
  ]);
});

test("presses use the press stake and totals add up", () => {
  const run = play("AAAHHHHHH" + "BBBHHHHHH", "state.stakePress = 2.5; state.stakeFront = 10");
  assert.deepEqual(bets(run), [
    ["Front 9", 3, 10], ["Press 3-9", 1, 2.5],
    ["Back 9", -3, -5], ["Press 12-18", -1, -2.5], ["Overall 18", 0, 0]
  ]);
  assert.equal(run("finalHeadline()"), "Player 1 wins $5");
});

test("no press opens on the last hole of a bet", () => {
  assert.equal(bets(play("HHHHHHHAA" + "HHHHHHHHH")).length, 3);
});

test("a skipped hole is reported and stops only the bets that contain it", () => {
  const run = play("AH-HHHHHH" + "AHHHHHHHH");
  assert.equal(run("missingHoles().join()"), "3");
  assert.equal(run("roundComplete()"), false);
  assert.deepEqual(bets(run), [["Front 9", 1, null], ["Back 9", 1, 5], ["Overall 18", 1, null]]);
});

test("holes not reached yet are not reported as skipped", () => {
  assert.equal(play("AHB---------------")("missingHoles().length"), 0);
});

test("a match for no money still names the winner", () => {
  const zero = "state.stakeFront = state.stakeBack = state.stake18 = state.stakePress = 0";
  const run = play("BHHHHHHHH" + "HHHHHHHHH", zero);
  assert.equal(run("finalHeadline()"), "Player 2 wins 1 up");
  assert.equal(run("resultText(settleAll().lines[0].thread, settleAll().lines[0].result)"), "Player 2 +$0");
});

test("strokes go to the hardest holes, twice past 18", () => {
  const run = loadApp();
  assert.equal(run("allocateBySI(3, BUILTIN_COURSES[0].si).map((v,i)=>v?i+1:0).filter(Boolean).join()"), "1,7,11");
  assert.equal(run("allocateBySI(20, BUILTIN_COURSES[0].si).reduce((a,b)=>a+b)"), 20);
  assert.equal(run("Math.max(...allocateBySI(20, BUILTIN_COURSES[0].si))"), 2);
});

test("best ball counts the lower net score", () => {
  const run = loadApp();
  run("state.numPlayers = 4; resizePlayerArrays(); state.holes[0].scores = [6,5,4,7]; state.strokes[0][0] = 2");
  assert.equal(run("sideValue('A',1)"), 4);
  assert.equal(run("sideWinner(1)"), "H");
});

test("renames made offline carry every old name until sent", () => {
  const run = loadApp();
  run("var mk = n => ({name:n, si:BUILTIN_COURSES[0].si, par:BUILTIN_COURSES[0].par})");
  run("saveSharedCache([Object.assign(mk('A'), {updatedAt:1})])");
  run("rememberCourse(mk('B'), mk('A')); rememberCourse(mk('C'), mk('B'))");
  assert.equal(run("loadCourses().map(c => c.name + ':' + c.replaces.sort()).join()"), "C:a,b");
  assert.equal(run("allCourses().filter(c => !c.builtin).map(c => c.name).join()"), "C");
  run("rememberCourse(mk('A'), mk('C'))");
  assert.equal(run("loadCourses().map(c => c.name + ':' + c.replaces.sort()).join()"), "A:b,c");
});

test("a course someone else deleted stops showing here", () => {
  const run = loadApp();
  run("rememberCourse({name:'Gone', si:BUILTIN_COURSES[0].si, par:BUILTIN_COURSES[0].par})");
  assert.equal(run("allCourses().some(c => c.name === 'Gone')"), true);
  run("markCourse(loadCourses()[0], {synced:true})");
  assert.equal(run("allCourses().some(c => c.name === 'Gone')"), false);
});

test("the newer of your copy and the shared copy of a course is shown", () => {
  const si = Array.from({ length: 18 }, (_, i) => i + 1);
  const c = (o) => ({ name: "Sahalee", si, par: Array(18).fill(4), ...o });
  const pick = (savedAt, updatedAt) => loadApp({
    "nassau-ledger-courses-v1": JSON.stringify([c({ savedAt })]),
    "nassau-ledger-shared-v1": JSON.stringify([c({ updatedAt })])
  })("JSON.stringify(allCourses().filter(c => c.name === 'Sahalee').map(c => !!c.shared))");
  assert.equal(pick(1, 2), "[true]");
  assert.equal(pick(3, 2), "[false]");
});
