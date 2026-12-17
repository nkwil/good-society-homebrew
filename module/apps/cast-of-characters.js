/**
 * Cast of Characters — actor-driven card grid.
 *
 * Supersedes the short-lived "book of uploaded pages" approach (v0.1.33 era),
 * which traded one upkeep burden (manual data entry per card) for another
 * (uploading and captioning an image for every character). Players asked for
 * the sheets to BE the source of truth. This version pulls every Major,
 * Connection, and NPC in the world, renders each as a styled card, and lets
 * the GM hide individual actors from the grid.
 *
 * ── Storage ───────────────────────────────────────────────────────────
 *
 * One world setting, `castExcludeIds`, holding an array of actor ids the GM
 * has chosen to omit from the cast. Everything else is derived from the
 * actor itself at render time — so renaming a character, swapping a portrait,
 * or editing a role updates the cast without a round trip.
 *
 * World-scoped so every player sees the same cast. Writes are GM-only (world
 * settings are GM-writable only; the Manage toggle is behind an isGM gate).
 *
 * ── Card content ──────────────────────────────────────────────────────
 *
 * Each card maps actor fields onto the Figma "dating-sim ID card" layout:
 *   - Portrait        → profilePic(actor) (persona-aware per §8.5)
 *   - Honorific       → peerage for Majors; type label otherwise
 *   - Name            → profileName(actor)
 *   - Subtitle        → family relationship (Major) / relationshipLabel
 *                       (Connection) / role (NPC) — italicised below the name
 *   - Theme           → actor.system.theme, drives the plum / accent palette
 *
 * Clicking a card opens that actor's sheet.
 */

import { profilePic, profileName } from '../helpers/profile-pic.js';
import { showsGmUi } from '../helpers/player-preview.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const NS = 'good-society-homebrew';
const EXCLUDE_SETTING = 'castExcludeIds';
const CAST_TYPES = ['major-character', 'connection', 'npc'];

let _instance = null;

/* ── Data ──────────────────────────────────────────────────────────── */

/** Read the set of actor-ids the GM has hidden from the cast. */
function _excludedSet() {
  try {
    const raw = game.settings.get(NS, EXCLUDE_SETTING);
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

/** Persist the excluded set. GM-only (world setting). */
async function _writeExcluded(ids) {
  if (!game.user?.isGM) return;
  await game.settings.set(NS, EXCLUDE_SETTING, [...new Set(ids)]);
}

/* ── Open / refresh ────────────────────────────────────────────────── */

/** Open the cast grid. Available to everyone; GM-only controls render inside. */
export function openCastOfCharacters() {
  if (!_instance) _instance = new CastOfCharactersApp();
  _instance._manage = false;
  _instance.render({ force: true });
  return _instance;
}

/** Re-render the cast if it is open. Wired to:
 *   - the `castExcludeIds` setting's onChange (new exclusions visible everywhere)
 *   - the `updateActor` / `createActor` / `deleteActor` hooks via registerCastHooks()
 */
export function refreshCastApps() {
  if (_instance?.rendered) _instance.render();
}

/* ── Hooks ─────────────────────────────────────────────────────────── */

/**
 * Register the live-sync hooks. Called from good-society.js at `ready`. Keeps
 * the grid in step with sheet edits without each client having to care about
 * its own actor list.
 */
export function registerCastHooks() {
  const refreshIfRelevant = (actor) => {
    if (!actor || !CAST_TYPES.includes(actor.type)) return;
    refreshCastApps();
  };
  Hooks.on('updateActor', refreshIfRelevant);
  Hooks.on('createActor', refreshIfRelevant);
  Hooks.on('deleteActor', refreshIfRelevant);
}

/* ── Card builder ──────────────────────────────────────────────────── */

/**
 * Derive the small-caps honorific that sits above the name — the "LADY"
 * / "MISS" line in the Figma. Pulled from peerage for Majors; falls back to
 * the actor type for Connections and NPCs so the slot is never empty.
 */
function _honorific(actor) {
  const sys = actor.system ?? {};
  if (actor.type === 'major-character') {
    const peerage = sys.bio?.peerage;
    const key = peerage === 'heir'
      ? 'heir'
      : peerage === 'foreign'
        ? 'foreign'
        : peerage === 'new-arrival'
          ? 'newArrival'
          : 'major';
    return game.i18n.localize(`GOODSOCIETY.castOfCharacters.honorific.${key}`);
  }
  if (actor.type === 'connection') return game.i18n.localize('GOODSOCIETY.castOfCharacters.honorific.connection');
  return game.i18n.localize('GOODSOCIETY.castOfCharacters.honorific.npc');
}

/** The italic subtitle under the name (relationship / role / family tie). */
function _subtitle(actor) {
  const sys = actor.system ?? {};
  if (actor.type === 'connection') {
    return (sys.bio?.relationshipLabel ?? '').trim();
  }
  if (actor.type === 'npc') {
    return (sys.bio?.role ?? '').trim();
  }
  if (actor.type === 'major-character') {
    const family = sys.familyId ? game.actors?.get(sys.familyId) : null;
    if (family?.name) {
      return game.i18n.format('GOODSOCIETY.castOfCharacters.ofHouse', { name: family.name });
    }
    return (sys.bio?.appearance ?? '').trim();
  }
  return '';
}

/**
 * Build the per-card context. Done in the class so test harnesses can
 * instantiate the app without hitting the real game world — but kept as a
 * module-private helper so the hbs context stays flat.
 */
function _buildCard(actor, { excluded, showingHidden }) {
  const isExcluded = excluded.has(actor.id);
  return {
    id:         actor.id,
    name:       profileName(actor),
    honorific:  _honorific(actor),
    subtitle:   _subtitle(actor),
    portrait:   profilePic(actor),
    themeId:    actor.system?.theme ?? 'npc',
    isExcluded,
    // Only render muted / hidden cards in manage mode; the normal view hides
    // them entirely so a casual browse looks clean.
    render:     showingHidden || !isExcluded,
  };
}

/* ── App ───────────────────────────────────────────────────────────── */

export class CastOfCharactersApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'gs-cast-of-characters',
    classes: ['good-society', 'gs-cast'],
    window: {
      frame: true,
      positioned: true,
      title: 'GOODSOCIETY.castOfCharacters.windowTitle',
    },
    position: { width: 1060, height: 780 },
    actions: {
      openActor:      CastOfCharactersApp.#openActor,
      toggleManage:   CastOfCharactersApp.#toggleManage,
      toggleExclude:  CastOfCharactersApp.#toggleExclude,
    },
  };

  static PARTS = {
    main: {
      template: 'systems/good-society-homebrew/templates/apps/cast-of-characters.hbs',
    },
  };

  /** Per-client UI state. GM-only toggle; players never see it. */
  _manage = false;

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);

    const excluded = _excludedSet();
    const isGM = showsGmUi();
    // The cast is a public "who's in the story" roster — every Major,
    // Connection and NPC appears for every viewer. Hiding a character from
    // players is done through the GM's Manage toggle (the castExcludeIds
    // list), NOT through Foundry per-actor ownership. An NPC the GM creates
    // without granting Observer should still show up in the cast — that's
    // the whole point of the surface.
    const visibleActors = (game.actors?.filter(
      a => CAST_TYPES.includes(a.type),
    ) ?? []);

    // Group by type so the grid can label each section.
    const byType = { 'major-character': [], connection: [], npc: [] };
    for (const actor of visibleActors) {
      const card = _buildCard(actor, { excluded, showingHidden: isGM && this._manage });
      if (!card.render) continue;
      byType[actor.type]?.push(card);
    }

    // Stable alpha order within each group (persona name wins, matching
    // profileName) so re-renders don't shuffle cards around.
    for (const list of Object.values(byType)) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }

    const groups = [
      { key: 'major-character', label: game.i18n.localize('GOODSOCIETY.castOfCharacters.group.majors'),      cards: byType['major-character'] },
      { key: 'connection',      label: game.i18n.localize('GOODSOCIETY.castOfCharacters.group.connections'), cards: byType.connection },
      { key: 'npc',             label: game.i18n.localize('GOODSOCIETY.castOfCharacters.group.npcs'),        cards: byType.npc },
    ].filter(g => g.cards.length > 0);

    ctx.isGM        = isGM;
    ctx.manageMode  = isGM && this._manage;
    ctx.groups      = groups;
    ctx.hasCards    = groups.length > 0;
    ctx.excludedCount = excluded.size;
    return ctx;
  }

  /* ── Actions ───────────────────────────────────────────────────── */

  static #openActor(event, target) {
    const id = target?.closest?.('[data-actor-id]')?.dataset?.actorId;
    if (!id) return;
    const actor = game.actors?.get(id);
    if (!actor) return;
    // In manage mode a click should NOT barge into the sheet — the manage
    // toggle button is its own control. Players never hit this branch.
    if (this._manage) return;
    actor.sheet?.render(true);
  }

  static #toggleManage() {
    if (!game.user?.isGM) return;
    this._manage = !this._manage;
    this.render();
  }

  static async #toggleExclude(event, target) {
    if (!game.user?.isGM) return;
    const id = target?.closest?.('[data-actor-id]')?.dataset?.actorId;
    if (!id) return;
    const next = _excludedSet();
    if (next.has(id)) next.delete(id);
    else next.add(id);
    await _writeExcluded([...next]);
  }
}
