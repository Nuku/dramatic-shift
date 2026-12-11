/**
 * Pure calculation utilities for Dramatic Shift.
 * Kept free of Foundry globals so they can be unit-tested directly in Node.
 */

const D20_FACES = 20;

/**
 * Clamp a number to [min, max].
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Calculate the combined HP percentage of all player characters in the active party.
 * Strictly considers actors with `type === "character"` so familiars, companions,
 * and allied NPCs in the party sheet do not skew the total.
 *
 * @param {Iterable<object>|null|undefined} partyMembers
 * @returns {{ ratio: number, current: number, max: number, memberCount: number } | null}
 */
export function calculatePartyHealth(partyMembers) {
  if (!partyMembers) return null;

  let current = 0;
  let max = 0;
  let memberCount = 0;

  for (const actor of partyMembers) {
    if (!actor || actor.type !== "character") continue;

    const hp = actor.system?.attributes?.hp;
    const maxHp = Number(hp?.max);
    const currentHp = Number(hp?.value);

    if (!Number.isFinite(maxHp) || maxHp <= 0) continue;

    const clampedCurrent = Number.isFinite(currentHp) ? clamp(currentHp, 0, maxHp) : 0;
    current += clampedCurrent;
    max += maxHp;
    memberCount += 1;
  }

  if (memberCount === 0 || max <= 0) return null;

  return {
    ratio: clamp(current / max, 0, 1),
    current,
    max,
    memberCount
  };
}

/**
 * Compute the continuous shift strength `s` in [0, 1] given the party's current health ratio.
 *
 * When `hpRatio >= activationThreshold`, returns 0 (pure uniform d20, exponent k = 1).
 * As `hpRatio` drops from `activationThreshold` to 0, ramps smoothly up to `maxStrength`
 * following `(missingFraction ^ curveExponent) * maxStrength`.
 *
 * This strength maps to a continuous power-curve exponent `k = 1 + s` applied to EVERY d20 roll:
 * - `s = 0` -> `k = 1.0` (uniform d20, avg 10.50)
 * - `s = 1` -> `k = 2.0` (advantage/disadvantage-equivalent distribution, avg 13.83 / 7.18)
 *
 * @param {number} hpRatio
 * @param {{ maxStrength?: number, curveExponent?: number, activationThreshold?: number }} [options]
 * @returns {number}
 */
export function computeShiftStrength(hpRatio, options = {}) {
  if (!Number.isFinite(hpRatio)) return 0;

  const maxStrength = clamp(Number(options.maxStrength ?? 0.7), 0, 1);
  const curveExponent = Math.max(0.1, Number(options.curveExponent ?? 1.5));
  const activationThreshold = clamp(Number(options.activationThreshold ?? 1.0), 0.05, 1);

  if (maxStrength <= 0) return 0;

  const clampedRatio = clamp(hpRatio, 0, 1);
  if (clampedRatio >= activationThreshold) return 0;

  const missingFraction = (activationThreshold - clampedRatio) / activationThreshold;
  return clamp(Math.pow(missingFraction, curveExponent) * maxStrength, 0, 1);
}

/** Backwards-compatible alias for `computeShiftStrength`. */
export const computeShiftProbability = computeShiftStrength;

/**
 * Apply the continuous HP-scaled power curve to a single raw d20 face (1-20).
 *
 * Every roll is smoothly shifted by the same continuous curve `k = 1 + strength`:
 * - Uniform jitter within the face's 1/20 bucket turns discrete `first` into exact Uniform[0, 1).
 * - Players ("up"):   `u' = u^(1/k)`       -> monotonically nudges every roll upward.
 * - Monsters ("down"): `u' = 1 - (1-u)^(1/k)` -> exact mirror, nudges every roll downward.
 *
 * @param {number} first - Raw unweighted d20 face (1-20)
 * @param {() => number} randomUniform - Function returning a uniform float in [0, 1)
 * @param {number} strength - Continuous shift strength in [0, 1]
 * @param {"up" | "down"} [direction="up"] - Shift direction ("up" = players, "down" = monsters)
 * @returns {{
 *   result: number,
 *   applied: boolean,
 *   changed: boolean,
 *   first: number,
 *   direction: "up" | "down",
 *   strength: number,
 *   exponent: number
 * }}
 */
export function shiftD20Face(first, randomUniform, strength, direction = "up") {
  const s = clamp(Number(strength) || 0, 0, 1);
  if (!(s > 0)) {
    return {
      result: first,
      applied: false,
      changed: false,
      first,
      direction,
      strength: 0,
      exponent: 1
    };
  }

  const k = 1 + s;
  const jitter = clamp(randomUniform(), 0, 1 - Number.EPSILON);
  const u = clamp((first - 1 + jitter) / D20_FACES, 0, 1 - Number.EPSILON);

  const uShifted =
    direction === "down"
      ? 1 - Math.pow(1 - u, 1 / k)
      : Math.pow(u, 1 / k);

  const result = clamp(Math.floor(uShifted * D20_FACES) + 1, 1, D20_FACES);

  return {
    result,
    applied: true,
    changed: result !== first,
    first,
    direction,
    strength: s,
    exponent: k
  };
}

/**
 * Convenience wrapper that draws a raw d20 face via `drawFace()` and applies `shiftD20Face`.
 *
 * @param {() => number} drawFace
 * @param {() => number} randomUniform
 * @param {number} strength
 * @param {"up" | "down"} [direction="up"]
 * @returns {number}
 */
export function rollWeightedD20(drawFace, randomUniform, strength, direction = "up") {
  return shiftD20Face(drawFace(), randomUniform, strength, direction).result;
}

/**
 * Compute the exact theoretical expected value of a d20 under a continuous power-curve strength.
 *
 * For `k = 1 + strength`:
 * - Upward:   `20 - sum_{f=1..19} (f/20)^k`
 * - Downward: `1 + sum_{f=1..19} (f/20)^k`
 *
 * @param {number} strength
 * @param {"up" | "down"} [direction="up"]
 * @returns {number}
 */
export function expectedD20Value(strength, direction = "up") {
  const k = 1 + clamp(Number(strength) || 0, 0, 1);
  let cdfSum = 0;
  for (let f = 1; f < D20_FACES; f++) {
    cdfSum += Math.pow(f / D20_FACES, k);
  }
  return direction === "down" ? 1 + cdfSum : D20_FACES - cdfSum;
}

/**
 * Determine which side ("player", "monster", or "none") an actor belongs to for roll weighting.
 * Recognizes PF2e/SF2e `alliance` so party-allied NPCs are not penalized as monsters.
 *
 * @param {object | null | undefined} actor
 * @returns {"player" | "monster" | "none"}
 */
export function classifyActorSide(actor) {
  if (!actor || typeof actor !== "object") return "none";

  const type = actor.type;
  const alliance = actor.alliance;

  if (type === "character") {
    return alliance === "opposition" ? "monster" : "player";
  }

  if (alliance === "party") {
    return "none";
  }

  if (type === "npc" || type === "hazard" || alliance === "opposition") {
    return "monster";
  }

  return "none";
}
