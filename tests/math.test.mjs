import assert from "node:assert/strict";
import test from "node:test";
import { consumeMatchingShifts, extractD20Results } from "../scripts/gm-badge.mjs";
import {
  calculatePartyHealth,
  classifyActorSide,
  computeShiftProbability,
  expectedD20Value,
  rollWeightedD20,
  rollWeightedD20Detailed
} from "../scripts/math.mjs";

function makeActor(type, value, max, alliance = undefined) {
  return {
    type,
    alliance,
    system: {
      attributes: {
        hp: { value, max }
      }
    }
  };
}

test("calculatePartyHealth sums only character actors in the party", () => {
  const members = [
    makeActor("character", 20, 40),
    makeActor("character", 30, 60),
    makeActor("familiar", 0, 10),
    makeActor("npc", 5, 50),
    makeActor("vehicle", 10, 100)
  ];

  const result = calculatePartyHealth(members);
  assert.deepEqual(result, {
    ratio: 0.5,
    current: 50,
    max: 100,
    memberCount: 2
  });
});

test("calculatePartyHealth clamps negative and over-max HP values", () => {
  const members = [
    makeActor("character", -10, 50),
    makeActor("character", 70, 50)
  ];

  const result = calculatePartyHealth(members);
  assert.deepEqual(result, {
    ratio: 0.5,
    current: 50,
    max: 100,
    memberCount: 2
  });
});

test("calculatePartyHealth returns null when no valid party PCs exist", () => {
  assert.equal(calculatePartyHealth(null), null);
  assert.equal(calculatePartyHealth([]), null);
  assert.equal(calculatePartyHealth([makeActor("familiar", 5, 10)]), null);
  assert.equal(calculatePartyHealth([makeActor("character", 0, 0)]), null);
});

test("computeShiftProbability ramps smoothly from 0 at full HP to maxStrength at 0 HP", () => {
  const opts = { maxStrength: 0.7, curveExponent: 1.5, activationThreshold: 1.0 };

  assert.equal(computeShiftProbability(1.0, opts), 0);
  assert.equal(computeShiftProbability(0.0, opts), 0.7);

  const p75 = computeShiftProbability(0.75, opts);
  const p50 = computeShiftProbability(0.5, opts);
  const p25 = computeShiftProbability(0.25, opts);

  assert.ok(p75 > 0 && p75 < p50);
  assert.ok(p50 < p25 && p25 < 0.7);
});

test("computeShiftProbability respects activationThreshold and zero maxStrength", () => {
  const opts = { maxStrength: 0.7, curveExponent: 1.5, activationThreshold: 0.75 };
  assert.equal(computeShiftProbability(1.0, opts), 0);
  assert.equal(computeShiftProbability(0.75, opts), 0);
  assert.ok(computeShiftProbability(0.5, opts) > 0);
  assert.equal(computeShiftProbability(0.0, opts), 0.7);

  assert.equal(computeShiftProbability(0.1, { maxStrength: 0 }), 0);
});

test("rollWeightedD20 handles upward (player) and downward (monster) shifts", () => {
  let calls = 0;
  const drawOnce = () => {
    calls += 1;
    return 7;
  };
  assert.equal(rollWeightedD20(drawOnce, () => 0, 0, "up"), 7);
  assert.equal(rollWeightedD20(drawOnce, () => 0, 0, "down"), 7);
  assert.equal(calls, 2);

  const seq = [4, 17];
  let idxUp = 0;
  assert.equal(rollWeightedD20(() => seq[idxUp++], () => 0.1, 0.5, "up"), 17);
  assert.equal(idxUp, 2);

  let idxDown = 0;
  assert.equal(rollWeightedD20(() => seq[idxDown++], () => 0.1, 0.5, "down"), 4);
  assert.equal(idxDown, 2);

  let idxSkip = 0;
  assert.equal(rollWeightedD20(() => seq[idxSkip++], () => 0.9, 0.5, "down"), 4);
  assert.equal(idxSkip, 1);
});

test("rollWeightedD20 empirical mean matches theoretical expected value for players and monsters", () => {
  // Deterministic LCG for reproducible test
  let seed = 123456789;
  const rng = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const drawD20 = () => Math.floor(rng() * 20) + 1;

  for (const direction of ["up", "down"]) {
    for (const hpRatio of [1.0, 0.5, 0.25, 0.0]) {
      const p = computeShiftProbability(hpRatio);
      const trials = 60_000;
      let sum = 0;
      for (let i = 0; i < trials; i++) {
        sum += rollWeightedD20(drawD20, rng, p, direction);
      }
      const empirical = sum / trials;
      const expected = expectedD20Value(p, direction);
      assert.ok(
        Math.abs(empirical - expected) < 0.1,
        `direction=${direction} hpRatio=${hpRatio}: empirical ${empirical.toFixed(3)} vs expected ${expected.toFixed(3)}`
      );
    }
  }
});

test("classifyActorSide separates PCs, monsters/hazards, and party allies", () => {
  assert.equal(classifyActorSide(makeActor("character", 20, 40, "party")), "player");
  assert.equal(classifyActorSide(makeActor("character", 20, 40)), "player");
  assert.equal(classifyActorSide(makeActor("character", 20, 40, "opposition")), "monster");
  assert.equal(classifyActorSide(makeActor("npc", 30, 30, "opposition")), "monster");
  assert.equal(classifyActorSide(makeActor("npc", 30, 30)), "monster");
  assert.equal(classifyActorSide(makeActor("hazard", 10, 10, null)), "monster");
  assert.equal(classifyActorSide(makeActor("npc", 30, 30, "party")), "none");
  assert.equal(classifyActorSide(makeActor("familiar", 10, 10, "party")), "none");
  assert.equal(classifyActorSide(null), "none");
});

test("rollWeightedD20Detailed reports changed=true only when the second draw alters the face", () => {
  // Player upward tilt that improves the roll (4 -> 17)
  let i = 0;
  const upChanged = rollWeightedD20Detailed(() => [4, 17][i++], () => 0.1, 0.5, "up");
  assert.deepEqual(upChanged, {
    result: 17,
    triggered: true,
    changed: true,
    first: 4,
    second: 17,
    direction: "up",
    probability: 0.5
  });

  // Player upward tilt that triggered but did not change the outcome (15 vs 8 -> 15)
  i = 0;
  const upSame = rollWeightedD20Detailed(() => [15, 8][i++], () => 0.1, 0.5, "up");
  assert.equal(upSame.result, 15);
  assert.equal(upSame.triggered, true);
  assert.equal(upSame.changed, false);

  // Monster downward tilt that lowers the roll (18 -> 6)
  i = 0;
  const downChanged = rollWeightedD20Detailed(() => [18, 6][i++], () => 0.1, 0.5, "down");
  assert.deepEqual(downChanged, {
    result: 6,
    triggered: true,
    changed: true,
    first: 18,
    second: 6,
    direction: "down",
    probability: 0.5
  });
});

test("extractD20Results and consumeMatchingShifts correlate serialized rolls cleanly", () => {
  const rolls = [
    {
      dice: [
        { faces: 20, results: [{ result: 17 }] },
        { faces: 6, results: [{ result: 4 }] }
      ]
    }
  ];

  const faces = extractD20Results(rolls);
  assert.deepEqual(faces, [17]);

  const now = 1_000_000;
  const buffer = [
    { side: "player", direction: "up", first: 5, result: 17, hpRatio: 0.24, probability: 0.46, ts: now - 500 },
    { side: "monster", direction: "down", first: 19, result: 4, hpRatio: 0.24, probability: 0.46, ts: now - 200 }
  ];

  const matched = consumeMatchingShifts(faces, buffer, now);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].first, 5);
  assert.equal(matched[0].result, 17);
  assert.equal(buffer.length, 1);
});
