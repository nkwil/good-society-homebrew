import { profilePic } from '../helpers/profile-pic.js';
import { openFieldEditor } from '../helpers/edit-field-dialog.js';
import { viewerOwns } from '../helpers/player-preview.js';

/**
 * @typedef {import('@league-of-foundry-developers/foundry-vtt-types').Actor} Actor
 */

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/** Heir status values that represent a named heir (dot → positive/verdant). */
const HEIR_POSITIVE = new Set(['named-son', 'named-daughter', 'named-foster']);

export class FamilySheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  /**
   * Editability follows the VIEWER, not the logged-in user.
   *
   * While the GM previews as a player, a sheet the previewed player doesn't
   * own becomes read-only — which is the whole point of the preview, since
   * a GM otherwise owns every document. Outside preview `viewerOwns`
   * resolves against `game.user`, so this is exactly Foundry's own
   * behaviour and nothing changes.
   */
  get isEditable() {
    return super.isEditable && viewerOwns(this.document);
  }

  static DEFAULT_OPTIONS = {
    classes: ['good-society', 'sheet', 'actor', 'family'],
    position: { width: 580, height: 'auto' },
    window: { contentClasses: ['gs-family-sheet'] },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      openMajor:       FamilySheet.#openMajor,
      linkMajor:       FamilySheet.#linkMember,   // alias — older markup still works
      linkMember:      FamilySheet.#linkMember,
      unlinkMember:    FamilySheet.#unlinkMember,
      toggleVisibility: FamilySheet.#toggleVisibility,
      editNotes:       FamilySheet.#editNotes,
      pickCrest:       FamilySheet.#pickCrest,
      clearCrest:      FamilySheet.#clearCrest,
    },
  };

  static PARTS = {
    header:     { template: 'systems/good-society-homebrew/templates/actors/family/header.hbs' },
    crest:      { template: 'systems/good-society-homebrew/templates/actors/family/crest.hbs' },
    origin:     { template: 'systems/good-society-homebrew/templates/actors/family/origin.hbs' },
    reputation: { template: 'systems/good-society-homebrew/templates/actors/family/reputation.hbs' },
    notes:      { template: 'systems/good-society-homebrew/templates/actors/family/notes.hbs' },
    members:    { template: 'systems/good-society-homebrew/templates/actors/family/members.hbs' },
  };

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const system = this.actor.system;

    const familyName = system.familyName || this.actor.name || '';
    const familyInitial = (familyName[0] ?? 'F').toUpperCase();

    // Members are derived live from each actor's `system.familyId` —
    // there's no secondary list to keep in sync. Supports Majors,
    // Connections, and NPCs equally; legacy data still in
    // `memberMajorIds` is folded in so older worlds don't lose
    // members overnight.
    const CAST_TYPES = ['major-character', 'connection', 'npc'];
    const familyId = this.actor.id;
    const legacy = new Set(system.memberMajorIds ?? []);
    const memberActors = (game.actors?.filter(a =>
      CAST_TYPES.includes(a.type)
      && (a.system?.familyId === familyId || legacy.has(a.id))
    ) ?? []);

    const memberCount = memberActors.length;
    const heirStatusPositive = HEIR_POSITIVE.has(system.heirStatus);

    // GM notes rendered read-only (enriched) + ✎ button — v13's {{editor}}
    // helper doesn't open in ApplicationV2.
    const TextEditor =
      foundry.applications.ux?.TextEditor?.implementation
      ?? globalThis.TextEditor;
    const enrichedNotes = system?.notes
      ? await TextEditor.enrichHTML(system.notes, { async: true })
      : '';

    return {
      ...ctx,
      actor: this.actor,
      system,
      familyInitial,
      enrichedNotes,
      memberCount,
      heirStatusPositive,
      memberActors: memberActors.map(a => {
        const peerage = a.system?.bio?.peerage ?? '';
        // Subtitle fallback by type so Connection + NPC rows aren't
        // blank where the Major's peerage sits — this reads as "the
        // row's identity caption" regardless of actor kind.
        let subtitle = '';
        if (a.type === 'major-character') {
          subtitle = peerage ? game.i18n.localize(`GOODSOCIETY.major.peerage.${peerage}`) : '';
        } else if (a.type === 'connection') {
          subtitle = a.system?.bio?.relationshipLabel
            ?? game.i18n.localize('GOODSOCIETY.castOfCharacters.honorific.connection');
        } else if (a.type === 'npc') {
          subtitle = a.system?.bio?.role
            ?? game.i18n.localize('GOODSOCIETY.castOfCharacters.honorific.npc');
        }
        return {
          id: a.id,
          name: a.name,
          type: a.type,
          theme: a.system?.theme ?? 'npc',
          initial: (a.name?.[0] ?? '?').toUpperCase(),
          portraitUrl: profilePic(a),  // §8.5 token-based
          peerage: subtitle,
        };
      }),
    };
  }

  // House-styled — no _onRender theme override needed.

  static async #openMajor(event, target) {
    const actor = game.actors?.get(target.dataset.actorId);
    actor?.sheet?.render(true);
  }

  /** Add a Major, Connection, or NPC to this family. Writes
   *  `system.familyId` on the chosen actor; the Family sheet picks
   *  the member up on its next render via the derived members list. */
  static async #linkMember() {
    const CAST_TYPES = ['major-character', 'connection', 'npc'];
    const familyId = this.actor.id;
    const candidates = (game.actors?.filter(a =>
      CAST_TYPES.includes(a.type) && a.system?.familyId !== familyId
    ) ?? []);

    if (!candidates.length) {
      ui.notifications?.warn(game.i18n.localize('GOODSOCIETY.family.noMembersToLink'));
      return;
    }

    // Dividers are rendered as disabled <option> entries rather than
    // <optgroup> — <optgroup> looked right in markup but was swallowed
    // in some Foundry/browser combos, hiding every non-Major entry.
    // Plain options always render, and the GM still sees the type
    // grouping (Majors first, then Connections, then NPCs).
    const typeLabel = {
      'major-character': game.i18n.localize('GOODSOCIETY.castOfCharacters.group.majors'),
      'connection':      game.i18n.localize('GOODSOCIETY.castOfCharacters.group.connections'),
      'npc':             game.i18n.localize('GOODSOCIETY.castOfCharacters.group.npcs'),
    };
    const sections = CAST_TYPES
      .map(t => {
        const group = candidates.filter(a => a.type === t);
        if (!group.length) return '';
        const divider = `<option disabled>── ${typeLabel[t]} ──</option>`;
        const opts = group
          .map(a => `<option value="${a.id}">${foundry.utils.escapeHTML(a.name)}</option>`)
          .join('');
        return divider + opts;
      })
      .join('');

    const actorId = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize('GOODSOCIETY.family.linkMemberTitle') },
      content: `<label style="display:block;margin-bottom:6px">${game.i18n.localize('GOODSOCIETY.family.linkMemberSelect')}<select name="actorId" style="width:100%;margin-top:4px">${sections}</select></label>`,
      ok: {
        label: game.i18n.localize('GOODSOCIETY.family.linkMemberConfirm'),
        callback: (_ev, button) => button.form.elements.actorId.value,
      },
      rejectClose: false,
    });
    if (!actorId) return;

    const actor = game.actors?.get(actorId);
    if (!actor) return;

    await actor.update({ 'system.familyId': this.actor.id });

    // Prune the legacy memberMajorIds mirror so it doesn't re-surface
    // a previously-removed actor the next time the sheet renders.
    const legacy = this.actor.system.memberMajorIds ?? [];
    if (actor.type === 'major-character' && !legacy.includes(actorId)) {
      await this.actor.update({
        'system.memberMajorIds': [...legacy, actorId],
      });
    }
  }

  /** Remove an actor from this family. Clears both the actor's
   *  `familyId` and any legacy entry in `memberMajorIds`. */
  static async #unlinkMember(event, target) {
    const actorId = target?.dataset?.actorId
      ?? target?.closest?.('[data-actor-id]')?.dataset?.actorId;
    if (!actorId) return;
    const actor = game.actors?.get(actorId);
    if (actor?.system?.familyId === this.actor.id) {
      await actor.update({ 'system.familyId': '' });
    }
    const legacy = this.actor.system.memberMajorIds ?? [];
    if (legacy.includes(actorId)) {
      await this.actor.update({
        'system.memberMajorIds': legacy.filter(id => id !== actorId),
      });
    }
  }

  static async #toggleVisibility(event, target) {
    const field = target.dataset.field;
    const cycle = { secret: 'public', public: 'redacted', redacted: 'secret' };
    const current = this.actor.system.visibility[field] ?? 'secret';
    await this.actor.update({ [`system.visibility.${field}`]: cycle[current] });
  }

  static async #editNotes() {
    await openFieldEditor({
      document: this.actor,
      field: 'notes',
      label: game.i18n.localize('GOODSOCIETY.family.notes'),
    });
  }

  /**
   * Pick or upload an image for the family crest. Opens Foundry's
   * FilePicker scoped to images and writes the chosen path to
   * `system.crest.imageUrl`. The picker's upload button lets the GM
   * drag a fresh asset in if they don't already have one on the server.
   *
   * Default location: the world's data folder when no crest is set yet,
   * the current crest's folder when re-picking. This puts the upload
   * button next to the user's working files instead of dumping them at
   * the system root.
   */
  static async #pickCrest() {
    const FP = foundry.applications.apps.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) {
      ui.notifications?.error('FilePicker is unavailable in this Foundry build.');
      return;
    }
    const stored = this.actor.system?.crest?.imageUrl ?? '';
    const isCustomImage = stored && !stored.startsWith('icons/');
    const current = isCustomImage ? stored : `worlds/${game.world?.id ?? ''}/`;

    const picker = new FP({
      type: 'image',
      current,
      callback: async (path) => {
        await this.actor.update({ 'system.crest.imageUrl': path });
      },
    });
    return picker.render(true);
  }

  /** Remove the family crest image (revert to the monogram fallback). */
  static async #clearCrest() {
    await this.actor.update({ 'system.crest.imageUrl': '' });
  }
}
