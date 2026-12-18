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
  // Family CRUD matters too: renaming a family, changing its crest
  // motto, or deleting one should re-render the cast's family section
  // headers. Cast actor CRUD covers the member grid itself. Everything
  // else is a no-op.
  const refreshIfRelevant = (actor) => {
    if (!actor) return;
    if (!CAST_TYPES.includes(actor.type) && actor.type !== 'family') return;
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

    // Family-first grouping: each family actor becomes a section
    // header, its members slot inside; any cast actor with no
    // `system.familyId` (or a stale id) falls through to a
    // single "Unaffiliated" section at the bottom. Within a
    // section the Majors sit first, then Connections, then NPCs —
    // same visual order the type-only grouping used.
    const showingHidden = isGM && this._manage;
    const TYPE_ORDER = ['major-character', 'connection', 'npc'];
    const TYPE_LABEL = {
      'major-character': game.i18n.localize('GOODSOCIETY.castOfCharacters.group.majors'),
      'connection':      game.i18n.localize('GOODSOCIETY.castOfCharacters.group.connections'),
      'npc':             game.i18n.localize('GOODSOCIETY.castOfCharacters.group.npcs'),
    };

    // Index families by id for section-header lookup.
    const families = new Map();
    for (const f of (game.actors?.filter(a => a.type === 'family') ?? [])) {
      families.set(f.id, f);
    }

    // Bucket cards by family. "" is the unaffiliated bucket.
    const byFamily = new Map();
    const bucket = (fid) => {
      if (!byFamily.has(fid)) byFamily.set(fid, { 'major-character': [], connection: [], npc: [] });
      return byFamily.get(fid);
    };
    for (const actor of visibleActors) {
      const card = _buildCard(actor, { excluded, showingHidden });
      if (!card.render) continue;
      const rawFid = actor.system?.familyId ?? '';
      const fid = (rawFid && families.has(rawFid)) ? rawFid : '';
      bucket(fid)[actor.type]?.push(card);
    }

    // Stable alpha order inside every sub-bucket so re-renders don't
    // shuffle cards around.
    for (const buckets of byFamily.values()) {
      for (const list of Object.values(buckets)) {
        list.sort((a, b) => a.name.localeCompare(b.name));
      }
    }

    // Ordered list of family sections, then unaffiliated last.
    const familyIds = [...byFamily.keys()]
      .filter(id => id !== '')
      .sort((a, b) => (families.get(a).name ?? '').localeCompare(families.get(b).name ?? ''));

    const buildSection = (label, buckets, opts = {}) => {
      const subgroups = TYPE_ORDER
        .map(t => ({ key: t, label: TYPE_LABEL[t], cards: buckets[t] }))
        .filter(sg => sg.cards.length > 0);
      const totalCards = subgroups.reduce((n, sg) => n + sg.cards.length, 0);
      return {
        key: opts.key ?? label,
        label,
        subtitle: opts.subtitle ?? '',
        crestInitial: opts.crestInitial ?? '',
        memberCount: totalCards,
        subgroups,
      };
    };

    const groups = familyIds
      .map(fid => {
        const family = families.get(fid);
        // Use the family's own name verbatim — some are Houses, some
        // are guilds, some are clubs or circles. Don't frame the name.
        const name = family.system?.familyName || family.name;
        const motto = family.system?.crest?.motto ?? '';
        const initial = (name?.[0] ?? '?').toUpperCase();
        return buildSection(
          name,
          byFamily.get(fid),
          { key: `family-${fid}`, subtitle: motto, crestInitial: initial },
        );
      })
      .filter(section => section.subgroups.length > 0);

    if (byFamily.has('')) {
      const unaffiliated = buildSection(
        game.i18n.localize('GOODSOCIETY.castOfCharacters.unaffiliated'),
        byFamily.get(''),
        { key: 'unaffiliated' },
      );
      if (unaffiliated.subgroups.length > 0) groups.push(unaffiliated);
    }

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
