import { MODULE_ID, SETTINGS } from "./constants.mjs";
import { getSetting } from "./settings.mjs";

export const SHIFT_EVENTS = Symbol("dramaticShiftEvents");

const SOCKET_NAME = `module.${MODULE_ID}`;
const MAX_STORED_MESSAGES = 200;
const PENDING_TTL_MS = 10_000;

/** @type {Array<{ signature: string, events: Array<object>, ts: number }>} */
const pendingOutbound = [];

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

function rollSignature(rolls) {
  if (!Array.isArray(rolls) || rolls.length === 0) return "";
  return rolls
    .map((r) => `${r?.formula ?? ""}:${r?.total ?? ""}`)
    .join("|");
}

function prunePending(now) {
  for (let i = pendingOutbound.length - 1; i >= 0; i--) {
    if (now - pendingOutbound[i].ts > PENDING_TTL_MS) {
      pendingOutbound.splice(i, 1);
    }
  }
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
  const probText =
    typeof firstEvent?.probability === "number"
      ? `${(firstEvent.probability * 100).toFixed(0)}%`
      : "n/a";
  const directionWord = primarySide === "monster" ? "down" : "up";

  const el = document.createElement("div");
  el.className = `dramatic-shift-badge ${primarySide === "monster" ? "is-monster" : "is-player"}`;
  el.dataset.tooltip = `Dramatic Shift (GM only): Party HP ${hpText} | Shift chance ${probText} | Nudged ${directionWord}: ${shiftsText}`;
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
  // Capture tilted roll events from the rolling client before the ChatMessage is sent.
  // Nothing is written to the ChatMessage document or flags.
  Hooks.on("preCreateChatMessage", (message) => {
    const rolls = message?.rolls;
    if (!Array.isArray(rolls) || rolls.length === 0) return;

    const events = [];
    for (const roll of rolls) {
      const rollEvents = roll?.[SHIFT_EVENTS];
      if (Array.isArray(rollEvents) && rollEvents.length > 0) {
        events.push(...rollEvents);
      }
    }

    if (events.length === 0) return;

    const now = Date.now();
    prunePending(now);
    pendingOutbound.push({
      signature: rollSignature(rolls),
      events,
      ts: now
    });
  });

  // Once the ChatMessage has its assigned ID, deliver tilt events only to GM clients.
  Hooks.on("createChatMessage", (message, _options, userId) => {
    if (userId !== game.user?.id) return;
    if (pendingOutbound.length === 0) return;

    const now = Date.now();
    prunePending(now);

    const sig = rollSignature(message?.rolls);
    let idx = pendingOutbound.findIndex((entry) => entry.signature === sig);
    if (idx === -1) {
      idx = pendingOutbound.findIndex((entry) => now - entry.ts <= 3_000);
    }
    if (idx === -1) return;

    const [matched] = pendingOutbound.splice(idx, 1);

    if (game.user.isGM) {
      recordGmTilt(message.id, matched.events);
    } else {
      game.socket?.emit(SOCKET_NAME, {
        type: "tilt",
        messageId: message.id,
        events: matched.events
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
