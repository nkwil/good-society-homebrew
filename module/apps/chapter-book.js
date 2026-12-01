/**
 * The Chapter Book — paste in a chapter recap, players flip through it.
 *
 * Replaces the cluster of "look back" surfaces (Novel Reader, Session
 * Recaps, Session Notes, Session Debrief Viewer, Session Log preview) that
 * tried to assemble a history automatically from tracked events. In
 * practice the GM writes chapter recaps by hand, so this does exactly that
 * and nothing else.
 *
 * Deliberately the same shape as the Cast of Characters book: one item per
 * page, arrows and a rail to move between them, GM controls inline. Two
 * surfaces that behave identically are two surfaces nobody has to learn
 * twice.
 *
 * ── Storage ───────────────────────────────────────────────────────────
 *
 * One world setting, `chapters`, holding an ordered array of
 * `{ id, title, body }`. World settings replicate over Foundry's socket, so
 * a chapter the GM adds appears for every player within a round trip —
 * same reasoning as the Cast book and the Event Timeline.
 *
 * `body` is plain text, because the point is pasting prose in. It is
 * rendered into paragraphs on blank lines (and escaped) rather than stored
 * as HTML — see `_renderBody`.
 */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const NS = 'good-society-homebrew';
const SETTING = 'chapters';

let _instance = null;

/* ── Data ──────────────────────────────────────────────────────────── */

/**
 * The ordered chapter list. Always an array, even before the setting is
 * registered or if a world holds a malformed value.
 * @returns {Array<{id: string, title: string, body: string}>}
 */
export function getChapters() {
  try {
    const raw = game.settings.get(NS, SETTING);
    return Array.isArray(raw) ? raw.filter(c => c && typeof c === 'object') : [];
  } catch {
    return [];
  }
}

/** Persist the chapter list. GM-only; world settings are GM-writable. */
async function _writeChapters(chapters) {
  if (!game.user?.isGM) return;
  await game.settings.set(NS, SETTING, chapters);
}

/**
 * Plain text → paragraphs.
 *
 * Escaped first, so a recap containing `<` or an actor name with an
 * ampersand can never inject markup into the page. Blank lines separate
 * paragraphs; single newlines become line breaks, which is how pasted
 * prose usually reads.
 *
 * @param {string} text
 * @returns {string} HTML
 */
function _renderBody(text) {
  const escaped = foundry.utils.escapeHTML(String(text ?? ''));
  return escaped
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/* ── Open / refresh ────────────────────────────────────────────────── */

/** Open the chapter book. Everyone can read; GM controls render inside. */
export function openChapterBook() {
  if (!_instance) _instance = new ChapterBookApp();
  _instance.render({ force: true });
  return _instance;
}

/** Re-render the open book — wired to the setting's onChange, so every
 *  client refreshes when the GM adds or edits a chapter. */
export function refreshChapterBook() {
  if (_instance?.rendered) _instance.render();
}

/* ── One-time import from the old Session Recaps ───────────────────── */

/**
 * Carry any recaps written in the old Session Recaps surface across into
 * chapters, once, on the GM client.
 *
 * Runs before that surface is removed so nothing the GM typed is lost.
 * Idempotent two ways: it no-ops when chapters already exist, and it sets
 * a world flag so a GM who later deletes every chapter doesn't get the old
 * recaps silently resurrected.
 */
export async function migrateSessionRecapsToChapters() {
  if (!game.user?.isGM) return;
  const FLAG = 'chaptersImportedFromRecaps';
  let done = false;
  try { done = !!game.settings.get(NS, FLAG); } catch { return; }
  if (done) return;

  let recaps = {};
  try { recaps = game.settings.get(NS, 'sessionRecaps') ?? {}; } catch { /* setting gone already */ }

  const rows = Object.values(recaps)
    .filter(r => r && (String(r.title ?? '').trim() || String(r.summary ?? '').trim()))
    .sort((a, b) => (a.sessionNumber ?? 0) - (b.sessionNumber ?? 0));

  if (rows.length && getChapters().length === 0) {
    await _writeChapters(rows.map(r => ({
      id: foundry.utils.randomID(),
      title: String(r.title ?? '').trim()
        || game.i18n.format('GOODSOCIETY.chapters.importedTitle', { n: r.sessionNumber ?? '?' }),
      body: String(r.summary ?? ''),
    })));
    ui.notifications?.info(
      game.i18n.format('GOODSOCIETY.chapters.imported', { n: rows.length }),
    );
  }
  await game.settings.set(NS, FLAG, true);
}

/* ── App ───────────────────────────────────────────────────────────── */

export class ChapterBookApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'gs-chapter-book',
    classes: ['good-society', 'gs-chapter-book'],
    window: {
      frame: true,
      positioned: true,
      title: 'GOODSOCIETY.chapters.windowTitle',
    },
    position: { width: 760, height: 720 },
    actions: {
      prevChapter:   ChapterBookApp.#prevChapter,
      nextChapter:   ChapterBookApp.#nextChapter,
      gotoChapter:   ChapterBookApp.#gotoChapter,
      addChapter:    ChapterBookApp.#addChapter,
      editChapter:   ChapterBookApp.#editChapter,
      movePrev:      ChapterBookApp.#movePrev,
      moveNext:      ChapterBookApp.#moveNext,
      removeChapter: ChapterBookApp.#removeChapter,
    },
  };

  static PARTS = {
    main: { template: 'systems/good-society-homebrew/templates/apps/chapter-book.hbs' },
  };

  /** Current chapter index. Per-client view state, deliberately not in the
   *  world setting, so two people can read different chapters at once. */
  _index = 0;

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const chapters = getChapters();

    // Clamp: a chapter removed while someone was reading it would otherwise
    // leave this client pointing past the end of the array.
    if (this._index > chapters.length - 1) this._index = Math.max(0, chapters.length - 1);

    const current = chapters[this._index] ?? null;

    ctx.isGM         = !!game.user?.isGM;
    ctx.chapters     = chapters.map((c, i) => ({
      ...c,
      index: i,
      number: i + 1,
      isCurrent: i === this._index,
      displayTitle: String(c.title ?? '').trim()
        || game.i18n.format('GOODSOCIETY.chapters.untitled', { n: i + 1 }),
    }));
    ctx.hasChapters  = chapters.length > 0;
    ctx.current      = current;
    ctx.currentTitle = current
      ? (String(current.title ?? '').trim()
         || game.i18n.format('GOODSOCIETY.chapters.untitled', { n: this._index + 1 }))
      : '';
    ctx.currentBody  = current ? _renderBody(current.body) : '';
    ctx.chapterNumber = chapters.length ? this._index + 1 : 0;
    ctx.chapterCount  = chapters.length;
    ctx.canPrev      = this._index > 0;
    ctx.canNext      = this._index < chapters.length - 1;
    return ctx;
  }

  /* ── Navigation ─────────────────────────────────────────────────── */

  static #prevChapter() {
    if (this._index <= 0) return;
    this._index -= 1;
    this.render();
  }

  static #nextChapter() {
    if (this._index >= getChapters().length - 1) return;
    this._index += 1;
    this.render();
  }

  static #gotoChapter(event, target) {
    const i = Number(target?.dataset?.index);
    if (!Number.isInteger(i)) return;
    this._index = i;
    this.render();
  }

  /* ── GM editing ─────────────────────────────────────────────────── */

  /**
   * The paste-in dialog: a title line and a large textarea.
   * Shared by add and edit so the two behave identically.
   *
   * @param {{title?: string, body?: string, isNew?: boolean}} seed
   * @returns {Promise<{title: string, body: string}|null>}
   */
  async _promptChapter({ title = '', body = '', isNew = true } = {}) {
    const DialogV2 = foundry.applications.api.DialogV2;
    const esc = foundry.utils.escapeHTML;
    const content = `
      <div class="gs-chapter-form">
        <label class="gs-chapter-form__label" for="gs-chapter-title">
          ${game.i18n.localize('GOODSOCIETY.chapters.titleLabel')}
        </label>
        <input type="text" id="gs-chapter-title" name="title" value="${esc(title)}"
               placeholder="${game.i18n.localize('GOODSOCIETY.chapters.titlePlaceholder')}" />
        <label class="gs-chapter-form__label" for="gs-chapter-body">
          ${game.i18n.localize('GOODSOCIETY.chapters.bodyLabel')}
        </label>
        <textarea id="gs-chapter-body" name="body" rows="18"
                  placeholder="${game.i18n.localize('GOODSOCIETY.chapters.bodyPlaceholder')}">${esc(body)}</textarea>
      </div>
    `;
    return DialogV2.prompt({
      window: {
        title: game.i18n.localize(isNew
          ? 'GOODSOCIETY.chapters.addWindow'
          : 'GOODSOCIETY.chapters.editWindow'),
      },
      position: { width: 680 },
      content,
      ok: {
        label: game.i18n.localize('GOODSOCIETY.chapters.save'),
        callback: (_ev, button) => ({
          title: button.form.elements.title.value,
          body: button.form.elements.body.value,
        }),
      },
      rejectClose: false,
    });
  }

  static async #addChapter() {
    if (!game.user?.isGM) return;
    const result = await this._promptChapter({ isNew: true });
    if (!result) return;
    const chapters = getChapters();
    chapters.push({
      id: foundry.utils.randomID(),
      title: result.title.trim(),
      body: result.body,
    });
    await _writeChapters(chapters);
    // Land the reader on the chapter they just wrote.
    this._index = chapters.length - 1;
    this.render();
  }

  static async #editChapter() {
    if (!game.user?.isGM) return;
    const chapters = getChapters();
    const chapter = chapters[this._index];
    if (!chapter) return;
    const result = await this._promptChapter({
      title: chapter.title ?? '',
      body: chapter.body ?? '',
      isNew: false,
    });
    if (!result) return;
    chapters[this._index] = { ...chapter, title: result.title.trim(), body: result.body };
    await _writeChapters(chapters);
    this.render();
  }

  static async #movePrev() {
    if (!game.user?.isGM) return;
    const chapters = getChapters();
    const i = this._index;
    if (i <= 0 || !chapters[i]) return;
    [chapters[i - 1], chapters[i]] = [chapters[i], chapters[i - 1]];
    await _writeChapters(chapters);
    this._index = i - 1;
    this.render();
  }

  static async #moveNext() {
    if (!game.user?.isGM) return;
    const chapters = getChapters();
    const i = this._index;
    if (i >= chapters.length - 1 || !chapters[i]) return;
    [chapters[i + 1], chapters[i]] = [chapters[i], chapters[i + 1]];
    await _writeChapters(chapters);
    this._index = i + 1;
    this.render();
  }

  /** Remove the current chapter. Confirms — this is written prose with no
   *  undo once the world setting is overwritten. */
  static async #removeChapter() {
    if (!game.user?.isGM) return;
    const chapters = getChapters();
    const chapter = chapters[this._index];
    if (!chapter) return;

    const DialogV2 = foundry.applications.api.DialogV2;
    const name = String(chapter.title ?? '').trim()
      || game.i18n.format('GOODSOCIETY.chapters.untitled', { n: this._index + 1 });
    const ok = await DialogV2.confirm({
      window: { title: game.i18n.localize('GOODSOCIETY.chapters.removeWindow') },
      content: `<p>${game.i18n.format('GOODSOCIETY.chapters.removeConfirm', { name: foundry.utils.escapeHTML(name) })}</p>`,
      rejectClose: false,
    });
    if (!ok) return;

    chapters.splice(this._index, 1);
    await _writeChapters(chapters);
    if (this._index > chapters.length - 1) this._index = Math.max(0, chapters.length - 1);
    this.render();
  }

  /* ── Keyboard paging ────────────────────────────────────────────── */

  /** Left / right arrows turn the page. Bound per render through an
   *  AbortController so repeated renders never stack listeners. */
  _onRender(context, options) {
    super._onRender?.(context, options);
    this._keyController?.abort();
    this._keyController = new AbortController();
    this.element?.addEventListener('keydown', (ev) => {
      if (ev.target?.closest?.('input, textarea, select')) return;
      if (ev.key === 'ArrowLeft')  ChapterBookApp.#prevChapter.call(this);
      if (ev.key === 'ArrowRight') ChapterBookApp.#nextChapter.call(this);
    }, { signal: this._keyController.signal });
  }

  _onClose(options) {
    this._keyController?.abort();
    this._keyController = null;
    super._onClose?.(options);
  }
}
