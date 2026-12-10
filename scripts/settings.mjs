import { DEFAULTS, MODULE_ID, SETTINGS } from "./constants.mjs";

export function registerSettings() {
  game.settings.register(MODULE_ID, SETTINGS.ENABLED, {
    name: "DRAMATIC_SHIFT.Settings.Enabled.Name",
    hint: "DRAMATIC_SHIFT.Settings.Enabled.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.ENABLED]
  });

  game.settings.register(MODULE_ID, SETTINGS.COMBAT_ONLY, {
    name: "DRAMATIC_SHIFT.Settings.CombatOnly.Name",
    hint: "DRAMATIC_SHIFT.Settings.CombatOnly.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.COMBAT_ONLY]
  });

  game.settings.register(MODULE_ID, SETTINGS.PLAYER_ENABLED, {
    name: "DRAMATIC_SHIFT.Settings.PlayerEnabled.Name",
    hint: "DRAMATIC_SHIFT.Settings.PlayerEnabled.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.PLAYER_ENABLED]
  });

  game.settings.register(MODULE_ID, SETTINGS.MAX_STRENGTH, {
    name: "DRAMATIC_SHIFT.Settings.MaxStrength.Name",
    hint: "DRAMATIC_SHIFT.Settings.MaxStrength.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 1, step: 0.05 },
    default: DEFAULTS[SETTINGS.MAX_STRENGTH]
  });

  game.settings.register(MODULE_ID, SETTINGS.MONSTER_ENABLED, {
    name: "DRAMATIC_SHIFT.Settings.MonsterEnabled.Name",
    hint: "DRAMATIC_SHIFT.Settings.MonsterEnabled.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.MONSTER_ENABLED]
  });

  game.settings.register(MODULE_ID, SETTINGS.MONSTER_MAX_STRENGTH, {
    name: "DRAMATIC_SHIFT.Settings.MonsterMaxStrength.Name",
    hint: "DRAMATIC_SHIFT.Settings.MonsterMaxStrength.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 1, step: 0.05 },
    default: DEFAULTS[SETTINGS.MONSTER_MAX_STRENGTH]
  });

  game.settings.register(MODULE_ID, SETTINGS.CURVE_EXPONENT, {
    name: "DRAMATIC_SHIFT.Settings.CurveExponent.Name",
    hint: "DRAMATIC_SHIFT.Settings.CurveExponent.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0.5, max: 3.0, step: 0.1 },
    default: DEFAULTS[SETTINGS.CURVE_EXPONENT]
  });

  game.settings.register(MODULE_ID, SETTINGS.ACTIVATION_THRESHOLD, {
    name: "DRAMATIC_SHIFT.Settings.ActivationThreshold.Name",
    hint: "DRAMATIC_SHIFT.Settings.ActivationThreshold.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0.25, max: 1.0, step: 0.05 },
    default: DEFAULTS[SETTINGS.ACTIVATION_THRESHOLD]
  });

  game.settings.register(MODULE_ID, SETTINGS.SHOW_GM_BADGE, {
    name: "DRAMATIC_SHIFT.Settings.ShowGmBadge.Name",
    hint: "DRAMATIC_SHIFT.Settings.ShowGmBadge.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.SHOW_GM_BADGE]
  });

  game.settings.register(MODULE_ID, SETTINGS.DEBUG_LOGGING, {
    name: "DRAMATIC_SHIFT.Settings.DebugLogging.Name",
    hint: "DRAMATIC_SHIFT.Settings.DebugLogging.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.DEBUG_LOGGING]
  });
}

export function getSetting(key) {
  return game.settings.get(MODULE_ID, key);
}
