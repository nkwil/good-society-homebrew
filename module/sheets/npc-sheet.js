/**
 * @typedef {import('@league-of-foundry-developers/foundry-vtt-types').Actor} Actor
 */

import { profilePic, profileName } from '../helpers/profile-pic.js';
import { fitDossierNames } from '../helpers/responsive-name.js';
import { bindAutogrowTextareas } from '../helpers/textarea-autogrow.js';
import { bindImageUploadOn, setActorPortrait } from '../helpers/upload-image.js';
import { viewerOwns, showsGmUi } from '../helpers/player-preview.js';

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

export class NpcSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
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
    classes: ['good-society', 'sheet', 'actor', 'npc'],
    // Single-page dossier — same paper card + 220×220 cameo as Major and
    // Connection sheets, but slimmer (NPCs have no resolve, no impressions,
    // no linked Major). Width 680 px, height auto.
    position: { width: 680, height: 'auto' },
    window: { contentClasses: ['gs-npc-sheet'] },
    // ApplicationV2 sheets do NOT auto-submit form inputs by default.
    // Without this, every named input/textarea on the sheet (name field,
    // sceneInfo.subtitle, sceneInfo.hoverSummary) is visual-only — the
    // user's change never persists to actor.system. Same pattern as the
    // Major sheet.
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
    actions: {
      promoteToConnection: NpcSheet.#promoteToConnection,
      grantToPlayer:       NpcSheet.#grantToPlayer,
      pickToken:           NpcSheet.#pickToken,
      pickFullBody:        NpcSheet.#pickFullBody,
      clearFullBody:       NpcSheet.#clearFullBody,
      toggleFullBodyToken: NpcSheet.#toggleFullBodyToken,
      setTokenMode:        NpcSheet.#setTokenMode,
      // Same DialogV2 textarea pattern as Major's editField + Connection's
      // editDescription — read-only enriched HTML on the sheet, ✎ button
      // opens the editor.
      editDescription:     NpcSheet.#editDescription,
      // Persona switcher popover — same plumbing as Major + Connection.
    },
  };

  static PARTS = {
    book: { template: 'systems/good-society-homebrew/templates/actors/npc/book.hbs' },
  };

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const system = this.actor.system;

    // Display name + portrait follow explicit-persona-only resolution.
    const portraitUrl = profilePic(this.actor);
    const displayName = profileName(this.actor);
    const portraitInitial = (displayName?.[0] ?? '?').toUpperCase();
    const hasActivePersona = !!system.activePersonaId;

    // Enrich description for read-only render on the dossier card; editing
    // happens via DialogV2 textarea (#editDescription action handler).
    const TextEditor =
      foundry.applications.ux?.TextEditor?.implementation
      ?? globalThis.TextEditor;
    const enrichedDescription = system.bio?.description
      ? await TextEditor.enrichHTML(system.bio.description, { async: true, secrets: viewerOwns(this.actor) })
      : '';

    return {
      ...ctx,
      actor: this.actor,
      system,
      portraitUrl,
      portraitInitial,
      displayName,
      hasActivePersona,
      // VN-style full-body art + toggle. `fullBodyUrl` stores the asset;
      // `useFullBodyToken` says whether the on-canvas token currently
      // uses it (standing sprite) or falls back to the portrait.
      fullBodyUrl: system?.bio?.fullBodyUrl ?? '',
      useFullBodyToken: !!system?.bio?.useFullBodyToken,
      // Family picker options — same shape as the Connection sheet uses.
      familyId: system?.familyId ?? '',
      familyOptions: (game.actors?.filter(a => a.type === 'family') ?? [])
        .map(f => ({
          id: f.id,
          name: f.system?.familyName || f.name,
          selected: f.id === (system?.familyId ?? ''),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      // Parsed pronoun set — see Major / Connection sheet for usage.
      enrichedDescription,
      // Presentation-level, so the GM row disappears while previewing as a
      // player (who would see a disabled no-op otherwise).
      isGM: showsGmUi(),
    };
  }

  /** Responsive cameo name sizing + slice/hidden name sync. Same patterns
   *  as Major + Connection sheets — the slice input ("everything after the
   *  ornament initial") must update the hidden `name="name"` field on every
   *  keystroke, or the form serializer writes the stale full name back on
   *  submit and typing has no visible effect. */
  _onRender(context, options) {
    super._onRender(context, options);

    // Auto-grow wrapping textareas (bio-line role, etc.) — belt-and-
    // suspenders alongside CSS `field-sizing: content` for older Chromium.
    bindAutogrowTextareas(this.element);

    if (this._nameFitAbort) this._nameFitAbort.abort();
    this._nameFitAbort = new AbortController();
    fitDossierNames(this.element, { signal: this._nameFitAbort.signal });

    // Drag-and-drop + paste image upload on the cameo (shared helper).
    this._cameoUploadCleanup?.();
    const cameo = this.element?.querySelector('[data-action="pickToken"]');
    if (cameo) {
      this._cameoUploadCleanup = bindImageUploadOn({
        element: cameo,
        destSubdir: 'portraits',
        onUploaded: async (path) => { await setActorPortrait(this.actor, path); },
      });
    }

    // Cameo name input is a plain `name="name"` text field — Foundry's
    // form serializer handles persistence directly. (See npc/book.hbs for
    // the rationale on dropping the previous slice + hidden-mirror split.)
  }

  static async #promoteToConnection() {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize('GOODSOCIETY.npc.promoteTitle') },
      content: `<p>${game.i18n.format('GOODSOCIETY.npc.promoteConfirm', { name: this.actor.name })}</p>`,
    });
    if (!confirmed) return;

    const sys = this.actor.system;
    const newActorData = {
      name: this.actor.name,
      type: 'connection',
      img: this.actor.img,
      ownership: foundry.utils.deepClone(this.actor.ownership ?? {}),
      system: {
        bio: {
          pronouns: sys.bio?.pronouns ?? '',
          relationshipLabel: '',
          description: sys.bio?.description ?? '',
          portraitUrl: sys.bio?.portraitUrl ?? '',
        },
        linkedMajorId: '',
        impressions: [],
        resolve: { current: 1, max: 5 },
        sceneInfo: {
          hoverSummary: sys.sceneInfo?.hoverSummary ?? '',
          publicTags: foundry.utils.deepClone(sys.sceneInfo?.publicTags ?? []),
        },
        theme: 'connection-green',
        personas: foundry.utils.deepClone(sys.personas ?? []),
        activePersonaId: sys.activePersonaId ?? '',
      },
    };

    const newActor = await Actor.create(newActorData);
    if (!newActor) {
      ui.notifications?.error(game.i18n.localize('GOODSOCIETY.npc.promoteFailed'));
      return;
    }

    await this.close();
    await this.actor.delete();
    newActor.sheet?.render(true);
    ui.notifications?.info(game.i18n.format('GOODSOCIETY.npc.promoteSuccess', { name: newActor.name }));
  }

  static async #grantToPlayer() {
    // Opens Foundry's built-in actor ownership dialog.
    new DocumentOwnershipConfig(this.actor, {}).render(true);
  }

  /** Edit the description in a DialogV2 textarea — same pattern as the
   *  Major dossier's #editField and the Connection sheet's #editDescription.
   *  The card on the sheet renders enriched HTML read-only; this opens the
   *  editing modal. */
  static async #editDescription() {
    const current = this.actor.system.bio?.description ?? '';
    const escaped = foundry.utils.escapeHTML(current);
    const result = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize('GOODSOCIETY.npc.editDescription') },
      position: { width: 560 },
      content: `<label style="display:block;margin-bottom:6px">${game.i18n.localize('GOODSOCIETY.npc.description')}
                <textarea name="description" rows="12"
                  style="width: 100%; min-height: 220px; font-family: var(--gs-body, serif); font-size: 14px; padding: 8px; box-sizing: border-box;">${escaped}</textarea></label>`,
      ok: {
        label: 'Save',
        callback: (_ev, button) => button.form.elements.description.value,
      },
      rejectClose: false,
    });
    if (result === null || result === undefined) return;
    await this.actor.update({ 'system.bio.description': result });
  }

  /** Full-body artwork — not routed through setActorPortrait. Writing
   *  `system.bio.fullBodyUrl` triggers the updateActor hook in
   *  fullbody-token-sync.js, which pushes the image onto prototypeToken
   *  and every placed Token document for the VN-style scene look. */
  static async #pickFullBody() {
    const FP = foundry.applications.apps.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) {
      ui.notifications?.error('FilePicker is unavailable in this Foundry build.');
      return;
    }
    const stored = this.actor.system?.bio?.fullBodyUrl;
    new FP({
      type: 'image',
      current: stored || `worlds/${game.world?.id ?? ''}/`,
      callback: async (path) => {
        if (!path) return;
        await this.actor.update({ 'system.bio.fullBodyUrl': path });
      },
    }).render(true);
  }

  static async #clearFullBody() {
    // Also drop the toggle — no image to show means the token should
    // go straight back to portrait mode without a second click.
    await this.actor.update({
      'system.bio.fullBodyUrl':      '',
      'system.bio.useFullBodyToken': false,
    });
  }

  /** Legacy single-button toggle; segmented control uses #setTokenMode. */
  static async #toggleFullBodyToken() {
    const next = !this.actor.system?.bio?.useFullBodyToken;
    if (next && !this.actor.system?.bio?.fullBodyUrl) {
      ui.notifications?.warn(game.i18n.localize('GOODSOCIETY.idcard.fullBodyToggleNoImage'));
      return;
    }
    await this.actor.update({ 'system.bio.useFullBodyToken': next });
  }

  static async #setTokenMode(event, target) {
    const mode = target?.dataset?.mode;
    if (mode !== 'portrait' && mode !== 'fullBody') return;
    const next = mode === 'fullBody';
    if (next === !!this.actor.system?.bio?.useFullBodyToken) return;
    if (next && !this.actor.system?.bio?.fullBodyUrl) {
      ui.notifications?.warn(game.i18n.localize('GOODSOCIETY.idcard.fullBodyToggleNoImage'));
      return;
    }
    await this.actor.update({ 'system.bio.useFullBodyToken': next });
  }

  /** Click portrait → FilePicker → write the picked image to the right
   *  place based on whether a persona is active (persona's tokenImageUrl)
   *  or true identity is active (actor.img + live token). See
   *  major-character-sheet.js#pickToken for the full rationale.
   *  Opens at a writable location (world folder, or current image's folder). */
  static async #pickToken() {
    const FP = foundry.applications.apps.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) {
      ui.notifications?.error('FilePicker is unavailable in this Foundry build.');
      return;
    }
    const stored = this.actor.prototypeToken?.texture?.src;
    const isCustomImage = stored && !stored.startsWith('icons/');
    const current = isCustomImage
      ? stored
      : `worlds/${game.world?.id ?? ''}/`;
    const sys = this.actor.system;
    const explicitPersona = sys?.activePersonaId
      ? (sys.personas ?? []).find(p => p.id === sys.activePersonaId)
      : null;
    const picker = new FP({
      type: 'image',
      current,
      callback: async (path) => {
        if (explicitPersona) {
          const toPlain = (p) => (p && typeof p.toObject === 'function') ? p.toObject() : { ...p };
          const updated = (sys.personas ?? []).map(p => {
            if (p.id !== explicitPersona.id) return toPlain(p);
            const plain = toPlain(p);
            plain.tokenImageUrl = path;
            return plain;
          });
          await this.actor.update({
            'system.personas': updated,
            'prototypeToken.texture.src': path,
          });
        } else {
          await this.actor.update({
            'img': path,
            'prototypeToken.texture.src': path,
          });
        }
      },
    });
    return picker.render(true);
  }
}
