import { MODULE_ID, SETTINGS } from "./constants.mjs";
import { recordLocalShift, registerGmBadgeHooks } from "./gm-badge.mjs";
import {
  calculatePartyHealth,
  classifyActorSide,
  computeShiftProbability,
  expectedD20Value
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
 * (such as manual physical dice entry) so we don't prompt the user twice.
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

  if (dieTerm.faces !== 20 || dieTerm.constructor?.DENOMINATION !== "d") return "none";
  if (getSetting(SETTINGS.COMBAT_ONLY) && !game.combat?.started) return "none";

  const side = resolveDieSide(dieTerm);
  if (side === "player" && !getSetting(SETTINGS.PLAYER_ENABLED)) return "none";
  if (side === "monster" && !getSetting(SETTINGS.MONSTER_ENABLED)) return "none";

  return side;
}

/**
 * Compute the current shift probabilities for both players and monsters.
 */
function getCurrentShiftState() {
  const health = getActivePartyHealth();
  if (!health) {
    return {
      health: null,
      player: { probability: 0, expectedValue: expectedD20Value(0, "up") },
      monster: { probability: 0, expectedValue: expectedD20Value(0, "down") }
    };
  }

  const shared = {
    curveExponent: getSetting(SETTINGS.CURVE_EXPONENT),
    activationThreshold: getSetting(SETTINGS.ACTIVATION_THRESHOLD)
  };

  const playerProb = getSetting(SETTINGS.PLAYER_ENABLED)
    ? computeShiftProbability(health.ratio, {
        ...shared,
        maxStrength: getSetting(SETTINGS.MAX_STRENGTH)
      })
    : 0;

  const monsterProb = getSetting(SETTINGS.MONSTER_ENABLED)
    ? computeShiftProbability(health.ratio, {
        ...shared,
        maxStrength: getSetting(SETTINGS.MONSTER_MAX_STRENGTH)
      })
    : 0;

  return {
    health,
    player: {
      probability: playerProb,
      expectedValue: expectedD20Value(playerProb, "up")
    },
    monster: {
      probability: monsterProb,
      expectedValue: expectedD20Value(monsterProb, "down")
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
      if (die.faces === 20 && die.constructor?.DENOMINATION === "d") {
        die[SHIFT_SIDE] = side;
      }
    }
  }

  return wrapped.apply(this, args);
}

/**
 * Async wrapper around `DiceTerm.prototype._roll` / `Die.prototype._roll`.
 * In Foundry v14, `_roll` invokes `#invokeFulfillmentHandler` directly rather than `randomFace()`.
 */
async function wrappedDieRoll(wrapped, options = {}) {
  const side = resolveActiveSide(this);
  if (side === "none" || isInteractiveFulfillment(this)) {
    return wrapped.call(this, options);
  }

  const state = getCurrentShiftState();
  const direction = side === "monster" ? "down" : "up";
  const probability = side === "monster" ? state.monster.probability : state.player.probability;

  if (!(probability > 0)) {
    return wrapped.call(this, options);
  }

  const first = await wrapped.call(this, options);
  if (typeof first !== "number" || !Number.isFinite(first)) {
    return first;
  }

  let result = first;
  let changed = false;

  if (CONFIG.Dice.randomUniform() < probability) {
    const second = await wrapped.call(this, options);
    if (typeof second === "number" && Number.isFinite(second)) {
      result = direction === "down" ? Math.min(first, second) : Math.max(first, second);
      changed = result !== first;
    }
  }

  if (changed) {
    recordLocalShift({
      side,
      direction,
      first,
      result,
      hpRatio: state.health?.ratio ?? null,
      probability
    });
  }

  if (getSetting(SETTINGS.DEBUG_LOGGING)) {
    const pct = state.health ? `${(state.health.ratio * 100).toFixed(1)}%` : "n/a";
    console.log(
      `[${MODULE_ID}] side=${side} (${direction}) | Party HP: ${pct} | p=${probability.toFixed(3)} | result=${result}${changed ? ` (shifted from ${first})` : ""}`
    );
  }

  return result;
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

  const dieOwnsRoll = Object.hasOwn(foundry.dice?.terms?.Die?.prototype ?? {}, "_roll");
  const rollTarget = dieOwnsRoll
    ? "foundry.dice.terms.Die.prototype._roll"
    : "foundry.dice.terms.DiceTerm.prototype._roll";
  const rollProto = dieOwnsRoll
    ? foundry.dice?.terms?.Die?.prototype
    : foundry.dice?.terms?.DiceTerm?.prototype;

  wrapMethod(rollTarget, rollProto, "_roll", wrappedDieRoll);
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
