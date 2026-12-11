<img src="assets/icon.svg" width="64" height="64" alt="">

# Dramatic Shift

A Foundry VTT v14 module for **PF2e** and **SF2e** that places a hidden hand on the scales: as the active party's combined PC health drops during combat, player `d20` rolls are subtly weighted upward and monster `d20` rolls are subtly weighted downward.

## Installation

**Requirements:** Foundry VTT **v14** with the **Pathfinder 2e (`pf2e`)** or **Starfinder 2e (`sf2e`)** game system.

### Manifest URL (Recommended)
1. Open Foundry VTT and go to **Add-on Modules** → **Install Module**.
2. Paste this URL into the **Manifest URL** field at the bottom:
   ```text
   https://github.com/Nuku/dramatic-shift/releases/latest/download/module.json
   ```
3. Click **Install**, then enable **Dramatic Shift** inside your PF2e/SF2e world under **Game Settings → Manage Modules**.

### Manual Installation
1. Download `module.zip` from the [latest GitHub Release](https://github.com/Nuku/dramatic-shift/releases/latest).
2. Extract it into your Foundry data folder at `Data/modules/dramatic-shift/` (so `module.json` sits directly inside `dramatic-shift/`).
3. Restart Foundry VTT and enable **Dramatic Shift** in your world's **Manage Modules** settings.

## How It Works

- **Party health scope:** Reads `game.actors.party.members` and sums `hp.value / hp.max` strictly across `character` actors (ignoring familiars, animal companions, NPCs, or ungrouped PC actors outside the active party).
- **Hidden weighting:** Wraps `foundry.dice.terms.Die.prototype.randomFace` and `foundry.dice.Roll.prototype._evaluate` (using `libWrapper` if installed) during started combats. No extra modifiers appear in chat cards, Dice Configuration stays untouched, and 3D dice (e.g., Dice So Nice) naturally land on the weighted face.
- **GM-only chat card badges:** Whenever a PC or monster `d20` result is actually changed by the shift, a subtle badge (e.g., `PC 4 → 17` or `NPC 18 → 6`, with party HP% and shift chance on hover) appears **only on the GM's screen**. Nothing is written to public `ChatMessage` flags, so players never see it in chat or in document data.
- **Smart actor classification:** Uses PF2e/SF2e actor type and `alliance` so:
  - Party PCs (including GM-rolled secret checks for PCs) are nudged **upward**.
  - Hostile NPCs and hazards (and unattributed GM `d20` rolls) are nudged **downward**.
  - Party-allied NPCs and familiars are left **unweighted**.
- **Continuous HP-scaled curve:** Every `d20` roll in combat is smoothly passed through a power curve `k = 1 + strength` where `strength = (1 - hpRatio)^1.5 * maxStrength` (default `maxStrength = 0.70`, `curveExponent = 1.5`, `activationThreshold = 1.0`). Rather than flipping a coin for advantage, every roll feels gentle, continuous pressure proportional to missing party HP (`u^(1/k)` upward for PCs; `1 - (1 - u)^(1/k)` downward for monsters):

| Party HP% | Curve Strength | Player Avg. `d20` | Monster Avg. `d20` |
| --- | --- | --- | --- |
| 100% | 0.0% | 10.50 (+0.00) | 10.50 (-0.00) |
| 75% | 8.8% | 10.90 (+0.40) | 10.10 (-0.40) |
| 50% | 24.7% | 11.54 (+1.04) | 9.46 (-1.04) |
| 25% | 45.5% | 12.24 (+1.74) | 8.76 (-1.74) |
| 10% | 59.8% | 12.68 (+2.18) | 8.32 (-2.18) |
| 0% | 70.0% | 12.97 (+2.47) | 8.03 (-2.47) |

## GM Settings

All settings are `world`-scoped (GM-only):

- **Enable Dramatic Shift** (`true`) — Master toggle.
- **Active Combat Only** (`true`) — Only weight rolls when an encounter has started.
- **Weight Player Rolls Upward** (`true`) — Enable/disable hidden upward weighting for player `d20`s.
- **Player Maximum Strength** (`0.70`) — Hidden advantage probability for players at 0% party HP (`0.0` to `1.0`).
- **Weight Monster Rolls Downward** (`true`) — Enable/disable hidden downward weighting for monster/hazard `d20`s.
- **Monster Maximum Strength** (`0.70`) — Hidden disadvantage probability for monsters at 0% party HP (`0.0` to `1.0`).
- **Curve Steepness** (`1.5`) — Higher values stay subtler at high HP and ramp harder at low HP.
- **Activation Threshold** (`1.0`) — Party HP ratio below which weighting begins.
- **Show GM-Only Tilt Badge on Chat Cards** (`true`) — Show the subtle GM-only shift indicator on chat cards when a roll changes.
- **Debug Logging** (`false`) — Console logging for testing (keep off during play).

## Testing

```bash
node --test tests/math.test.mjs
```
