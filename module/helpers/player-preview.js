/**
 * Player Preview — lets the GM see the world as one of their players
 * without logging out.
 *
 * ── The core distinction ──────────────────────────────────────────────
 *
 * "Being the GM" means two different things in this codebase, and preview
 * mode must only ever flip ONE of them:
 *
 *   1. AUTHORITY — `game.user.isGM`, used as a write guard. The GM client
 *      is the single writer for pendingChanges, session events, rumour
 *      socket actions, letter archiving, cycle dividers and migrations.
 *      Players emit socket requests and the GM client processes them.
 *      **Never fake this.** Faking it would stop the GM client processing
 *      player actions, breaking the game for everyone else at the table
 *      while the GM is "just looking".
 *
 *   2. PRESENTATION — which UI a viewer is shown, and which content is
 *      filtered out of it. That is what preview mode flips, via
 *      `showsGmUi()` below.
 *
 * So: every `if (!game.user?.isGM) return;` write guard stays exactly as
 * it is. Every *rendering* gate moves to `showsGmUi()`. Every *ownership*
 * question moves to `viewerOwns()` / `effectiveUser()`.
 *
 * ── Ownership ─────────────────────────────────────────────────────────
 *
 * Foundry resolves `document.isOwner` against `game.user`, and a GM owns
 * everything. That is why previewing as a *specific* user matters: it is
 * the only way to answer "can Kira actually see this?". `effectiveUser()`
 * returns the previewed user while preview is active, so ownership-derived
 * surfaces (owned Majors, letters addressed to you, editable sheets)
 * resolve against them instead of against the GM.
 *
 * ── Deliberate limits ─────────────────────────────────────────────────
 *
 * This is a faithful rehearsal of THIS SYSTEM's surfaces, not a security
 * boundary. Data the server already sent to the GM client stays on the GM
 * client; core Foundry chrome and third-party modules are only covered
 * where we explicitly mask them. Use it to answer "does the player UI look
 * and read correctly", not "can a player leak this".
 *
 * ── State ─────────────────────────────────────────────────────────────
 *
 * Preview state is in-memory and per-client. It is deliberately NOT
 * persisted: a reload always drops you back to being the GM, so it is
 * impossible to get stuck mid-session in a view you can't escape.
 */

const BODY_CLASS = 'gs-player-preview';

/** @type {string|null} id of the user being previewed; null = not previewing */
let _previewUserId = null;

/* ── State queries ─────────────────────────────────────────────────── */

/**
 * Is the local client currently previewing as a player?
 * Always false for non-GM users — a player can never enter preview mode.
 * @returns {boolean}
 */
export function isPreviewing() {
  return _previewUserId !== null && !!game.user?.isGM;
}

/**
 * The User document being previewed, or null when not previewing.
 * Returns null if the previewed user has since been deleted.
 * @returns {User|null}
 */
export function previewUser() {
  if (!isPreviewing()) return null;
  return game.users?.get(_previewUserId) ?? null;
}

/**
 * The user whose point of view should drive ownership and visibility.
 *
 * Use this anywhere the question is "what can the person looking at this
 * screen see?" — in place of `game.user`. Falls back to `game.user` so it
 * is always safe to call and is a no-op when preview is off.
 *
 * @returns {User}
 */
export function effectiveUser() {
  return previewUser() ?? game.user;
}

/**
 * Should GM-only interface be rendered for the local client?
 *
 * This is the presentation-level replacement for `game.user.isGM`. Use it
 * for: scene-control visibility, context flags consumed by templates,
 * GM-only sections, edit affordances, and content filters.
 *
 * Do NOT use it as a write guard — see the header note on authority.
 *
 * @returns {boolean}
 */
export function showsGmUi() {
  return !!game.user?.isGM && !isPreviewing();
}

/**
 * Does the viewer own this document at the given level?
 *
 * Resolves against `effectiveUser()`, so during preview it answers for the
 * previewed player rather than for the GM (who owns everything). When
 * preview is off this is exactly equivalent to the previous
 * `doc.testUserPermission(game.user, level)` behaviour.
 *
 * @param {foundry.abstract.Document|null} doc
 * @param {string} [level='OWNER'] - a CONST.DOCUMENT_OWNERSHIP_LEVELS key
 * @returns {boolean}
 */
export function viewerOwns(doc, level = 'OWNER') {
  if (!doc?.testUserPermission) return false;
  return doc.testUserPermission(effectiveUser(), level);
}

/* ── Transitions ───────────────────────────────────────────────────── */

/**
 * Enter preview mode as the given user.
 *
 * Refuses to preview as a GM (there would be nothing to see) and refuses
 * when the local client isn't a GM.
 *
 * @param {string} userId
 * @returns {boolean} whether preview was entered
 */
export function startPreview(userId) {
  if (!game.user?.isGM) return false;
  const target = game.users?.get(userId);
  if (!target) {
    ui.notifications?.warn(game.i18n.localize('GOODSOCIETY.playerPreview.noSuchUser'));
    return false;
  }
  if (target.isGM) {
    ui.notifications?.warn(game.i18n.localize('GOODSOCIETY.playerPreview.cannotPreviewGm'));
    return false;
  }
  _previewUserId = userId;
  _apply();
  return true;
}

/**
 * Leave preview mode and return to the GM's own view.
 * Safe to call when not previewing (no-op).
 */
export function endPreview() {
  if (_previewUserId === null) return;
  _previewUserId = null;
  _apply();
}

/**
 * Apply the current state to the DOM and tell the rest of the system to
 * re-render. `good-society.js` owns the refresh listener so this module
 * stays free of imports from the surfaces it affects (no import cycles).
 */
function _apply() {
  const previewing = isPreviewing();
  document.body.classList.toggle(BODY_CLASS, previewing);
  _renderBanner();
  Hooks.callAll('goodSociety.playerPreviewChanged', {
    previewing,
    userId: previewing ? _previewUserId : null,
    userName: previewUser()?.name ?? null,
  });
}

/**
 * Ask which player to preview as, then enter preview mode.
 *
 * Lists every non-GM user, active ones first — during a live session the
 * person you want is almost always already connected. Returns silently if
 * the world has no player users yet.
 */
export async function promptPlayerPreview() {
  if (!game.user?.isGM) return;

  const candidates = (game.users?.filter(u => !u.isGM) ?? [])
    .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));

  if (!candidates.length) {
    ui.notifications?.warn(game.i18n.localize('GOODSOCIETY.playerPreview.noPlayers'));
    return;
  }

  const options = candidates.map(u => {
    const suffix = u.active
      ? game.i18n.localize('GOODSOCIETY.playerPreview.online')
      : game.i18n.localize('GOODSOCIETY.playerPreview.offline');
    // Build via Option so the name is assigned as text, never parsed as markup.
    const opt = new Option(`${u.name} — ${suffix}`, u.id);
    return opt.outerHTML;
  }).join('');

  const content = `
    <p class="notes">${game.i18n.localize('GOODSOCIETY.playerPreview.dialogHint')}</p>
    <div class="form-group">
      <label for="gs-preview-user">${game.i18n.localize('GOODSOCIETY.playerPreview.dialogLabel')}</label>
      <select id="gs-preview-user" name="userId">${options}</select>
    </div>
  `;

  const userId = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize('GOODSOCIETY.playerPreview.dialogTitle') },
    content,
    ok: {
      label: game.i18n.localize('GOODSOCIETY.playerPreview.dialogConfirm'),
      callback: (_ev, button) => button.form.elements.userId.value,
    },
    rejectClose: false,
  });

  if (userId) startPreview(userId);
}

/* ── Banner ────────────────────────────────────────────────────────── */
/* Vanilla DOM per the §16 anti-pattern against ApplicationV2 for
 * overlay chrome. The banner is the only way out of preview mode, so it
 * must survive every re-render — it is parented to <body>, not to any
 * Foundry surface that could be torn down beneath it. */

let _banner = null;

function _renderBanner() {
  if (!isPreviewing()) {
    _banner?.remove();
    _banner = null;
    return;
  }

  const name = previewUser()?.name ?? '';
  if (!_banner) {
    _banner = document.createElement('div');
    _banner.className = 'gs-player-preview-banner';
    document.body.appendChild(_banner);
  }

  _banner.innerHTML = `
    <span class="gs-player-preview-banner__eyebrow">${game.i18n.localize('GOODSOCIETY.playerPreview.eyebrow')}</span>
    <span class="gs-player-preview-banner__name"></span>
    <button type="button" class="gs-player-preview-banner__exit">
      ${game.i18n.localize('GOODSOCIETY.playerPreview.exit')}
    </button>
  `;
  // Set the user's name as text, never as markup — user names are
  // author-controlled strings and must not be parsed as HTML.
  _banner.querySelector('.gs-player-preview-banner__name').textContent = name;
  _banner.querySelector('.gs-player-preview-banner__exit')
    .addEventListener('click', () => endPreview());
}

/* ── Registration ──────────────────────────────────────────────────── */

/**
 * Register the Escape-to-exit shortcut. Called from `good-society.js`.
 *
 * Escape is a cheap second exit route for when a surface renders over the
 * banner. It bails inside text editors so it never eats an edit.
 */
export function register() {
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !isPreviewing()) return;
    const t = ev.target;
    if (t?.closest?.('input, textarea, select, .ProseMirror, [contenteditable="true"]')) return;
    endPreview();
  });
}
