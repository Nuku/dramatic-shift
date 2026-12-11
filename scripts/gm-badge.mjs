import { MODULE_ID, SETTINGS } from "./constants.mjs";
import { getSetting } from "./settings.mjs";

const SOCKET_NAME = `module.${MODULE_ID}`;
const MAX_STORED_MESSAGES = 200;
const SHIFT_TTL_MS = 10_000;

/** @type {Array<{ side: string, direction: string, first: number, result: number, hpRatio: number | null, probability: number, ts: number }>} */
const recentLocalShifts = [];

/** @type {Map<string, Array<object>>} */
const gmTiltStore = new Map();

function storageKey() {
  return `${MODULE_ID}:gm-tilts:${game.world?.id ?? "default"}`;
}

function loadGmStore() {
  if (!game.user?.isGM) return;
  try {
    const raw = globalThis.sessionStorage?.getItem(storageKey());
    if (!raw) return;
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) return;
    for (const [id, events] of entries) {
      if (typeof id === "string" && Array.isArray(events) && events.length > 0) {
        gmTiltStore.set(id, events);
      }
    }
  } catch {
    // Ignore storage errors (private mode, quota, etc.)
  }
}

function saveGmStore() {
  if (!game.user?.isGM) return;
  try {
    while (gmTiltStore.size > MAX_STORED_MESSAGES) {
      const oldestKey = gmTiltStore.keys().next().value;
      gmTiltStore.delete(oldestKey);
    }
    const serialized = JSON.stringify(Array.from(gmTiltStore.entries()));
    globalThis.sessionStorage?.setItem(storageKey(), serialized);
  } catch {
    // Ignore storage errors
  }
}

function pruneRecentShifts(now) {
  for (let i = recentLocalShifts.length - 1; i >= 0; i--) {
    if (now - recentLocalShifts[i].ts > SHIFT_TTL_MS) {
      recentLocalShifts.splice(i, 1);
    }
  }
}

/**
 * Record a shifted d20 event produced on the local client.
 * Stored in a short-lived local buffer so correlation survives `roll.toJSON()`
 * serialization used by PF2e/SF2e when creating ChatMessages.
 *
 * @param {{ side: string, direction: string, first: number, result: number, hpRatio: number | null, probability: number }} event
 */
export function recordLocalShift(event) {
  const now = Date.now();
  pruneRecentShifts(now);
  recentLocalShifts.push({ ...event, ts: now });
}

/**
 * Extract all rolled d20 face results from a ChatMessage's rolls array.
 * @param {Array<object> | undefined} rolls
 * @returns {number[]}
 */
export function extractD20Results(rolls) {
  const results = [];
  if (!Array.isArray(rolls)) return results;

  for (const roll of rolls) {
    const dice = roll?.dice;
    if (!Array.isArray(dice)) continue;
    for (const die of dice) {
      if (die?.faces !== 20) continue;
      for (const r of die?.results ?? []) {
        if (typeof r?.result === "number") {
          results.push(r.result);
        }
      }
    }
  }

  return results;
}

/**
 * Consume matching recent local shift events for a set of d20 face results.
 * Exported for unit testing.
 *
 * @param {number[]} d20Results
 * @param {Array<object>} buffer
 * @param {number} [now]
 * @returns {Array<object>}
 */
export function consumeMatchingShifts(d20Results, buffer = recentLocalShifts, now = Date.now()) {
  for (let i = buffer.length - 1; i >= 0; i--) {
    if (now - buffer[i].ts > SHIFT_TTL_MS) {
      buffer.splice(i, 1);
    }
  }

  const matched = [];
  for (const face of d20Results) {
    const idx = buffer.findIndex((entry) => entry.result === face);
    if (idx !== -1) {
      const [event] = buffer.splice(idx, 1);
      matched.push({
        side: event.side,
        direction: event.direction,
        first: event.first,
        result: event.result,
        hpRatio: event.hpRatio,
        strength: event.strength ?? event.probability
      });
    }
  }

  return matched;
}

/**
 * Format a compact GM-only badge element for one or more shifted d20 events.
 * @param {Array<object>} events
 * @returns {HTMLElement}
 */
function buildTiltBadgeElement(events) {
  const primarySide = events[0]?.side === "monster" ? "monster" : "player";
  const label = primarySide === "monster" ? "NPC" : "PC";
  const shiftsText = events.map((e) => `${e.first} → ${e.result}`).join(", ");

  const firstEvent = events[0];
  const hpText =
    typeof firstEvent?.hpRatio === "number"
      ? `${(firstEvent.hpRatio * 100).toFixed(0)}%`
      : "n/a";
  const strengthVal = firstEvent?.strength ?? firstEvent?.probability;
  const strengthText =
    typeof strengthVal === "number"
      ? `${(strengthVal * 100).toFixed(0)}%`
      : "n/a";
  const directionWord = primarySide === "monster" ? "down" : "up";

  const el = document.createElement("div");
  el.className = `dramatic-shift-badge ${primarySide === "monster" ? "is-monster" : "is-player"}`;
  el.dataset.tooltip = `Dramatic Shift (GM only): Party HP ${hpText} | Strength ${strengthText} | Nudged ${directionWord}: ${shiftsText}`;
  el.title = el.dataset.tooltip;

  const icon = document.createElement("i");
  icon.className = "fa-solid fa-scale-unbalanced";
  icon.setAttribute("aria-hidden", "true");

  const text = document.createElement("span");
  text.textContent = `${label} ${shiftsText}`;

  el.append(icon, text);
  return el;
}

/**
 * Inject the GM-only badge into a chat message HTMLElement.
 * Never runs on non-GM clients.
 */
function renderBadgeOnElement(messageId, html) {
  if (!game.user?.isGM) return;
  if (!getSetting(SETTINGS.SHOW_GM_BADGE)) return;
  if (!html || html.querySelector(".dramatic-shift-badge")) return;

  const events = gmTiltStore.get(messageId);
  if (!events || events.length === 0) return;

  const container = html.querySelector(".message-content") ?? html;
  container.appendChild(buildTiltBadgeElement(events));
}

/**
 * Inject the badge into any already-rendered chat card matching `messageId`.
 */
function injectBadgeIntoDom(messageId) {
  if (!game.user?.isGM) return;
  if (!getSetting(SETTINGS.SHOW_GM_BADGE)) return;

  const nodes = document.querySelectorAll(`.chat-message[data-message-id="${messageId}"]`);
  for (const node of nodes) {
    renderBadgeOnElement(messageId, node);
  }
}

function recordGmTilt(messageId, events) {
  if (!game.user?.isGM) return;
  if (typeof messageId !== "string" || !Array.isArray(events) || events.length === 0) return;

  gmTiltStore.set(messageId, events);
  saveGmStore();
  injectBadgeIntoDom(messageId);
}

/**
 * Register hooks and GM-only socket listener for chat card tilt badges.
 */
export function registerGmBadgeHooks() {
  // Match newly created ChatMessages on the rolling client against recent shifted d20 faces.
  // Nothing is ever written to the public ChatMessage document or flags.
  Hooks.on("createChatMessage", (message, _options, userId) => {
    if (userId !== game.user?.id) return;
    if (recentLocalShifts.length === 0) return;

    const d20Results = extractD20Results(message?.rolls);
    if (d20Results.length === 0) return;

    const matched = consumeMatchingShifts(d20Results);
    if (matched.length === 0) return;

    if (game.user.isGM) {
      recordGmTilt(message.id, matched);
    } else {
      game.socket?.emit(SOCKET_NAME, {
        type: "tilt",
        messageId: message.id,
        events: matched
      });
    }
  });

  // Only GM clients listen for socket tilt updates and render badges on chat cards.
  if (game.user?.isGM) {
    loadGmStore();

    game.socket?.on(SOCKET_NAME, (payload) => {
      if (!game.user?.isGM) return;
      if (payload?.type !== "tilt") return;
      recordGmTilt(payload.messageId, payload.events);
    });

    Hooks.on("renderChatMessageHTML", (message, html) => {
      renderBadgeOnElement(message?.id, html);
    });
  }
}
