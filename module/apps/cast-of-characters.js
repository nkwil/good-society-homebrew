/**
 * Cast of Characters — a blank book of uploaded pages.
 *
 * This replaces the earlier actor-driven cast (a grid built from actors
 * flagged `inCast`, with a separate GM manager mode). The GM authors
 * character information as graphics outside Foundry and uploads each one
 * as a page; the system does not try to model what is on them.
 *
 * Why the change: maintaining NPC/Connection sheet data purely so a cast
 * grid could render it was more bookkeeping than the table wanted. A page
 * of artwork carries the same information with none of the upkeep.
 *
 * ── Storage ───────────────────────────────────────────────────────────
 *
 * One world setting, `castPages`, holding an ordered array of
 * `{ id, img, label }`. World settings replicate over Foundry's socket for
 * free, so a page the GM adds appears for every connected player within a
 * round trip — the same reasoning as the Event Timeline (§15, B-11).
 *
 * Writes are GM-only because world settings are GM-writable only. Players
 * never need to write here: the book is read-only for them by design.
 *
 * ── Images ────────────────────────────────────────────────────────────
 *
 * Pages store a path, not image data. Uploading happens through Foundry's
 * own FilePicker, so the file lands in the world's data directory and is
 * served to players like any other asset.
 */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const NS = 'good-society-homebrew';
const SETTING = 'castPages';

let _instance = null;

/* ── Data ──────────────────────────────────────────────────────────── */

/**
 * The ordered page list. Always returns an array, even before the setting
 * is registered or if a world has a malformed value on disk.
 * @returns {Array<{id: string, img: string, label: string}>}
 */
export function getCastPages() {
  try {
    const raw = game.settings.get(NS, SETTING);
    return Array.isArray(raw) ? raw.filter(p => p && typeof p.img === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Persist the page list. GM-only — a non-GM call is a silent no-op rather
 * than an error, because every caller here is already behind GM-only UI.
 * @param {Array} pages
 */
async function _writePages(pages) {
  if (!game.user?.isGM) return;
  await game.settings.set(NS, SETTING, pages);
}

/* ── Open / refresh ────────────────────────────────────────────────── */

/** Open the cast book. Available to everyone; GM controls render inside. */
export function openCastOfCharacters() {
  if (!_instance) _instance = new CastOfCharactersApp();
  _instance.render({ force: true });
  return _instance;
}

/**
 * Re-render the book if it is open. Wired to the `castPages` setting's
 * onChange in `good-society.js`, so every client refreshes when the GM
 * adds, removes or reorders a page.
 */
export function refreshCastApps() {
  if (_instance?.rendered) _instance.render();
}

/* ── App ───────────────────────────────────────────────────────────── */

export class CastOfCharactersApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'gs-cast-book',
    classes: ['good-society', 'gs-cast-book'],
    window: {
      frame: true,
      positioned: true,
      title: 'GOODSOCIETY.castOfCharacters.windowTitle',
    },
    position: { width: 860, height: 760 },
    actions: {
      prevPage:   CastOfCharactersApp.#prevPage,
      nextPage:   CastOfCharactersApp.#nextPage,
      gotoPage:   CastOfCharactersApp.#gotoPage,
      addPage:    CastOfCharactersApp.#addPage,
      renamePage: CastOfCharactersApp.#renamePage,
      movePrev:   CastOfCharactersApp.#movePrev,
      moveNext:   CastOfCharactersApp.#moveNext,
      removePage: CastOfCharactersApp.#removePage,
    },
  };

  static PARTS = {
    main: {
      template: 'systems/good-society-homebrew/templates/apps/cast-of-characters.hbs',
    },
  };

  /** Current page index. Per-client view state — deliberately not stored
   *  in the world setting, so two people can read different pages at once. */
  _index = 0;

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const pages = getCastPages();

    // Clamp: a page the GM removed while someone was reading it would
    // otherwise leave this client pointing past the end of the array.
    if (this._index > pages.length - 1) this._index = Math.max(0, pages.length - 1);

    const current = pages[this._index] ?? null;

    ctx.isGM        = !!game.user?.isGM;
    ctx.pages       = pages.map((p, i) => ({ ...p, index: i, isCurrent: i === this._index }));
    ctx.hasPages    = pages.length > 0;
    ctx.current     = current;
    ctx.currentIndex = this._index;
    ctx.pageNumber  = pages.length ? this._index + 1 : 0;
    ctx.pageCount   = pages.length;
    ctx.canPrev     = this._index > 0;
    ctx.canNext     = this._index < pages.length - 1;
    return ctx;
  }

  /* ── Navigation ─────────────────────────────────────────────────── */

  static #prevPage() {
    if (this._index <= 0) return;
    this._index -= 1;
    this.render();
  }

  static #nextPage() {
    if (this._index >= getCastPages().length - 1) return;
    this._index += 1;
    this.render();
  }

  static #gotoPage(event, target) {
    const i = Number(target?.dataset?.index);
    if (!Number.isInteger(i)) return;
    this._index = i;
    this.render();
  }

  /* ── GM editing ─────────────────────────────────────────────────── */

  /**
   * Add a page. Opens Foundry's FilePicker in image mode — the GM can pick
   * an asset already in the world or upload a new one from the same dialog.
   * The picker starts in the world's directory so repeat uploads land
   * together rather than wherever the picker last happened to be.
   */
  static async #addPage() {
    if (!game.user?.isGM) return;
    const FP = foundry.applications.apps.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) {
      ui.notifications?.error('FilePicker is unavailable in this Foundry build.');
      return;
    }
    new FP({
      type: 'image',
      current: `worlds/${game.world?.id ?? ''}/`,
      callback: async (path) => {
        if (!path) return;
        const pages = getCastPages();
        pages.push({ id: foundry.utils.randomID(), img: path, label: '' });
        await _writePages(pages);
        // Land the reader on the page they just added.
        this._index = pages.length - 1;
        this.render();
      },
    }).render(true);
  }

  /** Give the current page a caption (or clear it by submitting empty). */
  static async #renamePage() {
    if (!game.user?.isGM) return;
    const pages = getCastPages();
    const page = pages[this._index];
    if (!page) return;

    const DialogV2 = foundry.applications.api.DialogV2;
    const value = foundry.utils.escapeHTML(page.label ?? '');
    const label = await DialogV2.prompt({
      window: { title: game.i18n.localize('GOODSOCIETY.castOfCharacters.captionTitle') },
      content: `
        <p class="notes">${game.i18n.localize('GOODSOCIETY.castOfCharacters.captionHint')}</p>
        <input type="text" name="label" value="${value}"
               placeholder="${game.i18n.localize('GOODSOCIETY.castOfCharacters.captionPlaceholder')}" />
      `,
      ok: {
        label: game.i18n.localize('GOODSOCIETY.castOfCharacters.captionConfirm'),
        callback: (_ev, button) => button.form.elements.label.value,
      },
      rejectClose: false,
    });
    if (label === undefined || label === null) return;

    pages[this._index] = { ...page, label: label.trim() };
    await _writePages(pages);
    this.render();
  }

  static async #movePrev() {
    if (!game.user?.isGM) return;
    const pages = getCastPages();
    const i = this._index;
    if (i <= 0 || !pages[i]) return;
    [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]];
    await _writePages(pages);
    this._index = i - 1;
    this.render();
  }

  static async #moveNext() {
    if (!game.user?.isGM) return;
    const pages = getCastPages();
    const i = this._index;
    if (i >= pages.length - 1 || !pages[i]) return;
    [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]];
    await _writePages(pages);
    this._index = i + 1;
    this.render();
  }

  /**
   * Remove the current page. Confirms first — the page is a piece of work
   * the GM made elsewhere, and there is no undo on a world setting.
   * The uploaded file itself is left alone; only the reference is dropped.
   */
  static async #removePage() {
    if (!game.user?.isGM) return;
    const pages = getCastPages();
    const page = pages[this._index];
    if (!page) return;

    const DialogV2 = foundry.applications.api.DialogV2;
    const ok = await DialogV2.confirm({
      window: { title: game.i18n.localize('GOODSOCIETY.castOfCharacters.removeTitle') },
      content: `<p>${game.i18n.format('GOODSOCIETY.castOfCharacters.removeConfirm', {
        n: this._index + 1,
      })}</p>`,
      rejectClose: false,
    });
    if (!ok) return;

    pages.splice(this._index, 1);
    await _writePages(pages);
    if (this._index > pages.length - 1) this._index = Math.max(0, pages.length - 1);
    this.render();
  }

  /* ── Keyboard paging ────────────────────────────────────────────── */

  /**
   * Left / right arrows turn the page. Bound per render through an
   * AbortController so repeated renders never stack listeners — the same
   * pattern the letter composer uses.
   */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this._keyController?.abort();
    this._keyController = new AbortController();
    this.element?.addEventListener('keydown', (ev) => {
      if (ev.target?.closest?.('input, textarea, select')) return;
      if (ev.key === 'ArrowLeft')  CastOfCharactersApp.#prevPage.call(this);
      if (ev.key === 'ArrowRight') CastOfCharactersApp.#nextPage.call(this);
    }, { signal: this._keyController.signal });
  }

  _onClose(options) {
    this._keyController?.abort();
    this._keyController = null;
    super._onClose?.(options);
  }
}
