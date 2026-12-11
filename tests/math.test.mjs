import assert from "node:assert/strict";
import test from "node:test";
import { consumeMatchingShifts, extractD20Results } from "../scripts/gm-badge.mjs";
import {
  calculatePartyHealth,
  classifyActorSide,
  computeShiftStrength,
  expectedD20Value,
  rollWeightedD20,
  shiftD20Face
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

test("computeShiftStrength ramps smoothly from 0 at full HP to maxStrength at 0 HP", () => {
  const opts = { maxStrength: 0.7, curveExponent: 1.5, activationThreshold: 1.0 };

  assert.equal(computeShiftStrength(1.0, opts), 0);
  assert.equal(computeShiftStrength(0.0, opts), 0.7);

  const s75 = computeShiftStrength(0.75, opts);
  const s50 = computeShiftStrength(0.5, opts);
  const s25 = computeShiftStrength(0.25, opts);

  assert.ok(s75 > 0 && s75 < s50);
  assert.ok(s50 < s25 && s25 < 0.7);
});

test("computeShiftStrength respects activationThreshold and zero maxStrength", () => {
  const opts = { maxStrength: 0.7, curveExponent: 1.5, activationThreshold: 0.75 };
  assert.equal(computeShiftStrength(1.0, opts), 0);
  assert.equal(computeShiftStrength(0.75, opts), 0);
  assert.ok(computeShiftStrength(0.5, opts) > 0);
  assert.equal(computeShiftStrength(0.0, opts), 0.7);

  assert.equal(computeShiftStrength(0.1, { maxStrength: 0 }), 0);
});

test("shiftD20Face always shifts monotonically upward for players and downward for monsters", () => {
  // Zero strength leaves face unchanged
  const none = shiftD20Face(10, () => 0.5, 0, "up");
  assert.equal(none.result, 10);
  assert.equal(none.applied, false);
  assert.equal(none.changed, false);

  // Upward shift at strength 0.5 (k = 1.5): raw 10 -> 13 (monotonic >= first)
  const up = shiftD20Face(10, () => 0.5, 0.5, "up");
  assert.equal(up.applied, true);
  assert.equal(up.changed, true);
  assert.ok(up.result > 10 && up.result <= 20);

  // Downward shift at strength 0.5 (k = 1.5): raw 11 -> 8 (monotonic <= first)
  const down = shiftD20Face(11, () => 0.5, 0.5, "down");
  assert.equal(down.applied, true);
  assert.equal(down.changed, true);
  assert.ok(down.result < 11 && down.result >= 1);

  // Extremes stay in bounds 1..20
  assert.equal(shiftD20Face(20, () => 0.99, 1.0, "up").result, 20);
  assert.equal(shiftD20Face(1, () => 0.01, 1.0, "down").result, 1);
});

test("expectedD20Value matches known exact endpoints (k=1 uniform, k=2 advantage/disadvantage)", () => {
  assert.ok(Math.abs(expectedD20Value(0, "up") - 10.5) < 1e-9);
  assert.ok(Math.abs(expectedD20Value(0, "down") - 10.5) < 1e-9);
  assert.ok(Math.abs(expectedD20Value(1, "up") - 13.825) < 1e-9);
  assert.ok(Math.abs(expectedD20Value(1, "down") - 7.175) < 1e-9);
});

test("rollWeightedD20 empirical mean matches exact continuous power-curve expectation", () => {
  let seed = 123456789;
  const rng = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const drawD20 = () => Math.floor(rng() * 20) + 1;

  for (const direction of ["up", "down"]) {
    for (const hpRatio of [1.0, 0.5, 0.25, 0.0]) {
      const s = computeShiftStrength(hpRatio);
      const trials = 60_000;
      let sum = 0;
      for (let i = 0; i < trials; i++) {
        sum += rollWeightedD20(drawD20, rng, s, direction);
      }
      const empirical = sum / trials;
      const expected = expectedD20Value(s, direction);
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

test("extractD20Results and consumeMatchingShifts correlate serialized rolls cleanly", () => {
  const rolls = [
    {
      dice: [
        { faces: 20, results: [{ result: 13 }] },
        { faces: 6, results: [{ result: 4 }] }
      ]
    }
  ];

  const faces = extractD20Results(rolls);
  assert.deepEqual(faces, [13]);

  const now = 1_000_000;
  const buffer = [
    { side: "player", direction: "up", first: 10, result: 13, hpRatio: 0.24, strength: 0.46, ts: now - 500 },
    { side: "monster", direction: "down", first: 15, result: 12, hpRatio: 0.24, strength: 0.46, ts: now - 200 }
  ];

  const matched = consumeMatchingShifts(faces, buffer, now);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].first, 10);
  assert.equal(matched[0].result, 13);
  assert.equal(buffer.length, 1);
});
