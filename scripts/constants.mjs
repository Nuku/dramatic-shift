export const MODULE_ID = "dramatic-shift";

export const SETTINGS = Object.freeze({
  ENABLED: "enabled",
  COMBAT_ONLY: "combatOnly",
  PLAYER_ENABLED: "playerEnabled",
  MAX_STRENGTH: "maxStrength",
  MONSTER_ENABLED: "monsterEnabled",
  MONSTER_MAX_STRENGTH: "monsterMaxStrength",
  CURVE_EXPONENT: "curveExponent",
  ACTIVATION_THRESHOLD: "activationThreshold",
  SHOW_GM_BADGE: "showGmBadge",
  DEBUG_LOGGING: "debugLogging"
});

export const DEFAULTS = Object.freeze({
  [SETTINGS.ENABLED]: true,
  [SETTINGS.COMBAT_ONLY]: true,
  [SETTINGS.PLAYER_ENABLED]: true,
  [SETTINGS.MAX_STRENGTH]: 0.7,
  [SETTINGS.MONSTER_ENABLED]: true,
  [SETTINGS.MONSTER_MAX_STRENGTH]: 0.7,
  [SETTINGS.CURVE_EXPONENT]: 1.5,
  [SETTINGS.ACTIVATION_THRESHOLD]: 1.0,
  [SETTINGS.SHOW_GM_BADGE]: true,
  [SETTINGS.DEBUG_LOGGING]: false
});
