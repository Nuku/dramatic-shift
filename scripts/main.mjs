import { MODULE_ID, SETTINGS } from "./constants.mjs";
import { recordLocalShift, registerGmBadgeHooks } from "./gm-badge.mjs";
import {
  calculatePartyHealth,
  classifyActorSide,
  computeShiftStrength,
  expectedD20Value,
  shiftD20Face
} from "./math.mjs";
import { getSetting, registerSettings } from "./settings.mjs";

const SUPPORTED_SYSTEMS = new Set(["pf2e", "sf2e"]);
const SHIFT_SIDE = Symbol("dramaticShiftSide");

/**
 * Retrieve the active party's PC health summary.
 * Strictly inspects `game.actors.party.members` (no fallback to ungrouped actors).
 */
function getActivePartyHealth() {
  const party = game.actors?.party;
  if (!party?.members) return null;
  return calculatePartyHealth(party.members);
}

/**
 * Attempt to locate the rolling actor from a Foundry/PF2e/SF2e Roll instance.
 */
function extractActorFromRoll(roll) {
  const direct = roll?.data?.actor ?? roll?.options?.actor;
  if (direct && typeof direct === "object" && direct.type) {
    return direct;
  }

  const actorUuid = roll?.options?.actorUuid;
  if (typeof actorUuid === "string" && typeof fromUuidSync === "function") {
    try {
      const resolved = fromUuidSync(actorUuid);
      if (resolved && typeof resolved === "object" && resolved.type) {
        return resolved;
      }
    } catch {
      // Ignore unresolvable UUIDs and fall back to token/user role
    }
  }

  // Fallback for PF2e/SF2e CheckRoll where the Roll itself omits actor references:
  // if the GM has a single token selected (e.g. rolling a PC or NPC from the canvas/HUD), use its actor.
  const controlled = globalThis.canvas?.tokens?.controlled;
  if (game.user?.isGM && Array.isArray(controlled) && controlled.length === 1) {
    const tokenActor = controlled[0]?.actor;
    if (tokenActor && typeof tokenActor === "object" && tokenActor.type) {
      return tokenActor;
    }
  }

  return null;
}

/**
 * Check whether this die term is configured to use an interactive fulfillment method
 * (such as manual physical dice entry) so physical rolls are never altered.
 */
function isInteractiveFulfillment(dieTerm) {
  try {
    const fulfillment = CONFIG.Dice?.fulfillment;
    if (!fulfillment?.methods) return false;

    const diceConfig = game.settings.get("core", "diceConfiguration") ?? {};
    const denomKey = `d${dieTerm.faces}`;
    const methodKey =
      dieTerm.options?.fulfillment ??
      diceConfig[denomKey] ??
      fulfillment.defaultMethod ??
      "mersenne";

    return Boolean(fulfillment.methods[methodKey]?.interactive);
  } catch {
    return false;
  }
}

/**
 * Resolve which side ("player", "monster", or "none") a d20 Die term belongs to.
 */
function resolveDieSide(dieTerm) {
  if (dieTerm[SHIFT_SIDE]) {
    return dieTerm[SHIFT_SIDE];
  }
  return game.user?.isGM ? "monster" : "player";
}

/**
 * Determine whether hidden weighting should currently apply for this Die term,
 * and if so, which side ("player" | "monster") it applies to.
 */
function resolveActiveSide(dieTerm) {
  if (!SUPPORTED_SYSTEMS.has(game.system?.id)) return "none";
  if (!game.user) return "none";
  if (!getSetting(SETTINGS.ENABLED)) return "none";

  if (dieTerm.faces !== 20) return "none";
  if (getSetting(SETTINGS.COMBAT_ONLY) && !game.combat?.started) return "none";

  const side = resolveDieSide(dieTerm);
  if (side === "player" && !getSetting(SETTINGS.PLAYER_ENABLED)) return "none";
  if (side === "monster" && !getSetting(SETTINGS.MONSTER_ENABLED)) return "none";

  return side;
}

/**
 * Compute the current continuous shift strength and expected d20 values for both sides.
 */
function getCurrentShiftState() {
  const health = getActivePartyHealth();
  if (!health) {
    return {
      health: null,
      player: { strength: 0, expectedValue: expectedD20Value(0, "up") },
      monster: { strength: 0, expectedValue: expectedD20Value(0, "down") }
    };
  }

  const shared = {
    curveExponent: getSetting(SETTINGS.CURVE_EXPONENT),
    activationThreshold: getSetting(SETTINGS.ACTIVATION_THRESHOLD)
  };

  const playerStrength = getSetting(SETTINGS.PLAYER_ENABLED)
    ? computeShiftStrength(health.ratio, {
        ...shared,
        maxStrength: getSetting(SETTINGS.MAX_STRENGTH)
      })
    : 0;

  const monsterStrength = getSetting(SETTINGS.MONSTER_ENABLED)
    ? computeShiftStrength(health.ratio, {
        ...shared,
        maxStrength: getSetting(SETTINGS.MONSTER_MAX_STRENGTH)
      })
    : 0;

  return {
    health,
    player: {
      strength: playerStrength,
      expectedValue: expectedD20Value(playerStrength, "up")
    },
    monster: {
      strength: monsterStrength,
      expectedValue: expectedD20Value(monsterStrength, "down")
    }
  };
}

/**
 * Wrapper around `foundry.dice.Roll.prototype._evaluate` to tag d20 terms
 * with their rolling actor's side ("player", "monster", or "none").
 */
function wrappedRollEvaluate(wrapped, ...args) {
  const actor = extractActorFromRoll(this);
  const side = actor ? classifyActorSide(actor) : null;

  if (side) {
    for (const die of this.dice ?? []) {
      if (die.faces === 20) {
        die[SHIFT_SIDE] = side;
      }
    }
  }

  return wrapped.apply(this, args);
}

/**
 * Async wrapper around `DiceTerm.prototype.roll`.
 * Applies the continuous HP-scaled power curve to every digital d20 roll
 * (supporting both standard `Die` and custom RNG subclasses like `pcgdie`).
 */
async function wrappedDiceTermRoll(wrapped, options = {}) {
  const rollResult = await wrapped.call(this, options);
  if (!rollResult || typeof rollResult.result !== "number" || !Number.isFinite(rollResult.result)) {
    return rollResult;
  }
  if (options?.minimize || options?.maximize) {
    return rollResult;
  }

  const side = resolveActiveSide(this);
  if (side === "none" || isInteractiveFulfillment(this)) {
    return rollResult;
  }

  const state = getCurrentShiftState();
  const direction = side === "monster" ? "down" : "up";
  const strength = side === "monster" ? state.monster.strength : state.player.strength;

  if (!(strength > 0)) {
    return rollResult;
  }

  const detail = shiftD20Face(
    rollResult.result,
    CONFIG.Dice.randomUniform,
    strength,
    direction
  );

  if (detail.changed) {
    rollResult.result = detail.result;
    recordLocalShift({
      side,
      direction,
      first: detail.first,
      result: detail.result,
      hpRatio: state.health?.ratio ?? null,
      strength
    });
  }

  if (getSetting(SETTINGS.DEBUG_LOGGING)) {
    const pct = state.health ? `${(state.health.ratio * 100).toFixed(1)}%` : "n/a";
    console.log(
      `[${MODULE_ID}] side=${side} (${direction}) | Party HP: ${pct} | strength=${(strength * 100).toFixed(1)}% | result=${detail.result}${detail.changed ? ` (shifted from ${detail.first})` : ""}`
    );
  }

  return rollResult;
}

/**
 * Register a prototype wrapper via libWrapper if available, else patch directly.
 */
function wrapMethod(targetPath, obj, methodName, wrapperFn) {
  const libWrapperActive = game.modules.get("lib-wrapper")?.active && globalThis.libWrapper;
  if (libWrapperActive) {
    globalThis.libWrapper.register(MODULE_ID, targetPath, wrapperFn, "WRAPPER");
    return;
  }

  if (!obj || typeof obj[methodName] !== "function") {
    console.warn(`[${MODULE_ID}] Could not locate ${targetPath}.`);
    return;
  }

  const original = obj[methodName];
  obj[methodName] = function (...args) {
    return wrapperFn.call(this, original, ...args);
  };
}

function installWrappers() {
  wrapMethod(
    "foundry.dice.Roll.prototype._evaluate",
    foundry.dice?.Roll?.prototype,
    "_evaluate",
    wrappedRollEvaluate
  );

  wrapMethod(
    "foundry.dice.terms.DiceTerm.prototype.roll",
    foundry.dice?.terms?.DiceTerm?.prototype,
    "roll",
    wrappedDiceTermRoll
  );
}

Hooks.once("init", () => {
  registerSettings();
});

Hooks.once("ready", () => {
  if (!SUPPORTED_SYSTEMS.has(game.system?.id)) return;

  installWrappers();
  registerGmBadgeHooks();

  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      getPartyHealth: getActivePartyHealth,
      getCurrentShift: getCurrentShiftState
    };
  }
});
