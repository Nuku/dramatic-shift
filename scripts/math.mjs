/**
 * Pure calculation utilities for Dramatic Shift.
 * Kept free of Foundry globals so they can be unit-tested directly in Node.
 */

const UNIFORM_D20_EV = 10.5;
const ADVANTAGE_D20_BONUS_EV = 3.325; // E[max(d20, d20)] - E[d20] = 13.825 - 10.5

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
 * Compute the probability `p` in [0, 1] of applying hidden advantage on a player d20 roll
 * given the party's current health ratio in [0, 1].
 *
 * When `hpRatio >= activationThreshold`, returns 0 (pure uniform d20).
 * As `hpRatio` drops from `activationThreshold` to 0, ramps smoothly up to `maxStrength`
 * following `(missingFraction ^ curveExponent) * maxStrength`.
 *
 * @param {number} hpRatio
 * @param {{ maxStrength?: number, curveExponent?: number, activationThreshold?: number }} [options]
 * @returns {number}
 */
export function computeShiftProbability(hpRatio, options = {}) {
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

/**
 * Draw a d20 face using `drawFace()`, silently taking the higher ("up") or lower ("down")
 * of two draws with probability `probability`, returning full details for GM-only tracking.
 *
 * @param {() => number} drawFace - Function returning a single uniform d20 face (1-20)
 * @param {() => number} randomUniform - Function returning a uniform float in [0, 1)
 * @param {number} probability - Hidden advantage/disadvantage probability in [0, 1]
 * @param {"up" | "down"} [direction="up"] - Shift direction ("up" = players, "down" = monsters)
 * @returns {{
 *   result: number,
 *   triggered: boolean,
 *   changed: boolean,
 *   first: number,
 *   second: number | null,
 *   direction: "up" | "down",
 *   probability: number
 * }}
 */
export function rollWeightedD20Detailed(drawFace, randomUniform, probability, direction = "up") {
  const first = drawFace();
  if (!(probability > 0)) {
    return {
      result: first,
      triggered: false,
      changed: false,
      first,
      second: null,
      direction,
      probability: 0
    };
  }

  if (randomUniform() < probability) {
    const second = drawFace();
    const result = direction === "down" ? Math.min(first, second) : Math.max(first, second);
    return {
      result,
      triggered: true,
      changed: result !== first,
      first,
      second,
      direction,
      probability
    };
  }

  return {
    result: first,
    triggered: false,
    changed: false,
    first,
    second: null,
    direction,
    probability
  };
}

/**
 * Draw a d20 face using `drawFace()`, silently taking the higher ("up") or lower ("down")
 * of two draws with probability `probability`.
 *
 * @param {() => number} drawFace - Function returning a single uniform d20 face (1-20)
 * @param {() => number} randomUniform - Function returning a uniform float in [0, 1)
 * @param {number} probability - Hidden advantage/disadvantage probability in [0, 1]
 * @param {"up" | "down"} [direction="up"] - Shift direction ("up" = players, "down" = monsters)
 * @returns {number}
 */
export function rollWeightedD20(drawFace, randomUniform, probability, direction = "up") {
  return rollWeightedD20Detailed(drawFace, randomUniform, probability, direction).result;
}

/**
 * Compute the theoretical expected value of a d20 under a given shift probability and direction.
 *
 * @param {number} probability
 * @param {"up" | "down"} [direction="up"]
 * @returns {number}
 */
export function expectedD20Value(probability, direction = "up") {
  const p = clamp(Number(probability) || 0, 0, 1);
  const sign = direction === "down" ? -1 : 1;
  return UNIFORM_D20_EV + sign * ADVANTAGE_D20_BONUS_EV * p;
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
