/**
 * Responsive cameo name sizing.
 *
 * Strategy: actually MEASURE whether the rendered name overflows its
 * container, and shrink until it fits. Character-count heuristics turned
 * out too brittle (proportional fonts: 'W' is ~2.5× the width of 'i', and
 * the 56-px ornament initial is much wider than the 36-px input
 * characters), so we just iterate the scale down.
 *
 * Each `.dossier-cameo__name` container sets a CSS custom property
 * `--gs-name-scale` consumed by:
 *   - .dossier-cameo__name-initial   (56 px ornament)  → calc(56 * scale)
 *   - .dossier-cameo__name-input     (36 px input)     → calc(36 * scale)
 *   - .dossier-cameo__name-static    (36 px static)    → calc(36 * scale)
 *
 * Loop: start at scale 1 → check overflow → drop scale by step → repeat
 * until it fits or we hit the floor.
 */

const SCALE_MAX = 1.0;
// Lowered floor — very long names ("Dixon Ticonderoga Cloudcandle") were
// hitting the previous 0.45 floor and still clipping. Pushing to 0.30 lets
// names of ~30+ characters fit before falling back to overflow.
const SCALE_MIN = 0.30;
const SCALE_STEP = 0.05;

/** Read the container's available width minus its left padding. */
function _availableWidth(container) {
  const cs = getComputedStyle(container);
  const pl = parseFloat(cs.paddingLeft) || 0;
  const pr = parseFloat(cs.paddingRight) || 0;
  return container.clientWidth - pl - pr;
}

/**
 * Decide whether the name children currently fit inside `container`.
 *
 * `.dossier-cameo__name` is `display: flex` with the initial + input/static
 * as children. We sum the children's offsetWidth and compare against the
 * available width. A 1-px tolerance avoids spurious shrinks from
 * sub-pixel rounding.
 */
function _fits(container) {
  const avail = _availableWidth(container);
  if (avail <= 0) return true;  // not laid out yet — bail
  const initial = container.querySelector('.dossier-cameo__name-initial');
  const input = container.querySelector('.dossier-cameo__name-input');
  const staticEl = container.querySelector('.dossier-cameo__name-static');

  let needed = 0;
  if (initial) needed += initial.offsetWidth;
  if (input) {
    // For an editable input with flex: 1 + min-width: 0, the natural width
    // of the typed content lives in scrollWidth (clientWidth would have
    // already collapsed). Pad +2 px for the caret + browser fudge.
    needed += Math.max(input.scrollWidth, input.offsetWidth) + 2;
  } else if (staticEl) {
    needed += staticEl.offsetWidth;
  }
  return needed <= avail + 1;
}

/** Apply the smallest scale at or above the floor that fits the container. */
function _applyToContainer(container) {
  // Start at full size and let the next iteration shrink if needed.
  container.style.setProperty('--gs-name-scale', String(SCALE_MAX));
  // Force a synchronous layout before measuring.
  void container.offsetWidth;
  if (_fits(container)) return;

  // Walk the scale down by SCALE_STEP until it fits or we bottom out.
  for (let s = SCALE_MAX - SCALE_STEP; s >= SCALE_MIN; s -= SCALE_STEP) {
    container.style.setProperty('--gs-name-scale', s.toFixed(3));
    void container.offsetWidth;
    if (_fits(container)) return;
  }
  // Hit the floor. Stay at SCALE_MIN (any longer string would clip; that's
  // a deliberate trade-off — readability beats unbounded shrinkage).
  container.style.setProperty('--gs-name-scale', String(SCALE_MIN));
}

/**
 * Apply responsive sizing to every `.dossier-cameo__name` inside `rootEl`,
 * and (re-)bind input listeners so editable names re-fit as the user types.
 *
 * Idempotent: re-attaching listeners is safe because we use AbortController
 * to clean up any prior bindings on the same render cycle.
 *
 * @param {HTMLElement} rootEl                The sheet's root element.
 * @param {object}      [opts]
 * @param {AbortSignal} [opts.signal]         Optional; when provided, listeners auto-clean up on abort.
 */
export function fitDossierNames(rootEl, { signal } = {}) {
  if (!rootEl) return;
  const containers = rootEl.querySelectorAll('.dossier-cameo__name');
  for (const container of containers) {
    // Defer one frame so the container has a measurable layout — calling
    // _applyToContainer immediately on render can read offsetWidth = 0.
    requestAnimationFrame(() => _applyToContainer(container));

    const input = container.querySelector('.dossier-cameo__name-input');
    if (input) {
      input.addEventListener(
        'input',
        () => _applyToContainer(container),
        signal ? { signal } : undefined,
      );
    }
  }

  // The ID card's name inputs ride along on the same render pass.
  fitIdCardNames(rootEl, { signal });
}

/* ──────────────────────────────────────────────────────────────────────
 * ID-card name fitting
 *
 * Same problem as the cameo, different markup. `.gs-idcard__honorific`
 * and `.gs-idcard__name` are plain inputs with no ornament sibling, so
 * the cameo's flex-children sum doesn't apply — an input that is too
 * narrow for its value simply scrolls, and the tail of a long name is
 * silently cut off at the right edge with no visual cue that it is
 * there. ("Peggy Wonkington-Jaggsly" at 42 px needs 554 px and gets 414.)
 *
 * The fit test is therefore just scrollWidth vs clientWidth, and the
 * scale lands on the element itself as `--gs-fit-scale`, which its CSS
 * rule multiplies into the base font-size.
 * ────────────────────────────────────────────────────────────────────── */

/** Inputs that shrink to fit, and how far each may shrink. */
const FIT_INPUTS = [
  { selector: '.gs-idcard__name', min: 0.5 },
  { selector: '.gs-idcard__honorific', min: 0.6 },
  // Secondary lines shrink less far: they are already small, and below
  // ~11px they stop being readable at table distance.
  { selector: '.gs-idcard__epithet', min: 0.75 },
  { selector: '.gs-idcard__field-input', min: 0.7 },
  { selector: '.dossier-inner-conflict__side-input', min: 0.65 },
];

/** Inputs that size to their own value (so flanking ornaments hug the
 *  text), then shrink their type if the value outgrows the container. */
const HUG_INPUTS = [
  { selector: '.gs-conncard__honorific', min: 0.7 },
];

/** Width an input needs to show its whole value (or its placeholder). */
function _contentWidth(input) {
  input.style.width = '1px';
  void input.offsetWidth;
  // scrollWidth includes padding; +2 covers the caret and sub-pixel slop.
  return input.scrollWidth + 2;
}

/**
 * Size the input to its value. When the flex container clamps it (the
 * eyebrow's max-width), step the type down until the value fits.
 */
function _hugInput(input, min) {
  for (let s = SCALE_MAX; s >= min - 1e-9; s -= SCALE_STEP) {
    input.style.setProperty('--gs-fit-scale', s.toFixed(3));
    input.style.width = `${_contentWidth(input)}px`;
    void input.offsetWidth;
    if (_inputFits(input)) return;
  }
  input.style.setProperty('--gs-fit-scale', String(min));
  input.style.width = `${_contentWidth(input)}px`;
}

/** True when the input's value fits inside its own box. */
function _inputFits(input) {
  if (!input.clientWidth) return true;  // not laid out yet — bail
  return input.scrollWidth <= input.clientWidth + 1;
}

/** Step `--gs-fit-scale` down on one input until its value fits. */
function _fitInput(input, min) {
  input.style.setProperty('--gs-fit-scale', String(SCALE_MAX));
  void input.offsetWidth;
  if (_inputFits(input)) return;

  for (let s = SCALE_MAX - SCALE_STEP; s >= min; s -= SCALE_STEP) {
    input.style.setProperty('--gs-fit-scale', s.toFixed(3));
    void input.offsetWidth;
    if (_inputFits(input)) return;
  }
  // Floor reached. A name longer than this shrinks no further — past a
  // point an unreadably small name is worse than a truncated one.
  input.style.setProperty('--gs-fit-scale', String(min));
}

/**
 * Shrink the ID card's honorific + name to fit their boxes, and keep
 * them fitted as the user types.
 *
 * Called from `fitDossierNames` so both sheets pick it up through the
 * `_onRender` call they already make — no new wiring per sheet.
 *
 * @param {HTMLElement} rootEl
 * @param {object}      [opts]
 * @param {AbortSignal} [opts.signal]
 */
export function fitIdCardNames(rootEl, { signal } = {}) {
  if (!rootEl) return;
  _fitAllIdCard(rootEl, signal);

  // Widths are measured in whatever face is loaded at the time. If the
  // web font arrives after this render, every measurement was taken in the
  // fallback face and is wrong — re-fit once fonts settle. (Without this,
  // a title sized in Helvetica can end up clipped once Nunito lands.)
  const fonts = document.fonts;
  if (fonts) {
    fonts.ready.then(() => {
      if (!signal?.aborted && rootEl.isConnected) _refitIdCard(rootEl);
    });
    fonts.addEventListener(
      'loadingdone',
      () => { if (rootEl.isConnected) _refitIdCard(rootEl); },
      signal ? { signal } : undefined,
    );
  }
}

/**
 * Re-measure every fitted input without re-binding listeners.
 *
 * Exported for the sheets' card ⇄ mechanics flip: inputs on the face that
 * was `display: none` at render time measured as zero width and were left
 * at full size, so they must be re-fitted the moment that face is shown.
 *
 * @param {HTMLElement} rootEl
 */
export function refitIdCardNames(rootEl) {
  if (rootEl) _refitIdCard(rootEl);
}

function _refitIdCard(rootEl) {
  for (const { selector, min } of HUG_INPUTS) {
    for (const input of rootEl.querySelectorAll(selector)) _hugInput(input, min);
  }
  for (const { selector, min } of FIT_INPUTS) {
    for (const input of rootEl.querySelectorAll(selector)) _fitInput(input, min);
  }
}

function _fitAllIdCard(rootEl, signal) {
  for (const { selector, min } of HUG_INPUTS) {
    for (const input of rootEl.querySelectorAll(selector)) {
      requestAnimationFrame(() => _hugInput(input, min));
      input.addEventListener(
        'input',
        () => _hugInput(input, min),
        signal ? { signal } : undefined,
      );
    }
  }
  for (const { selector, min } of FIT_INPUTS) {
    for (const input of rootEl.querySelectorAll(selector)) {
      requestAnimationFrame(() => _fitInput(input, min));
      input.addEventListener(
        'input',
        () => _fitInput(input, min),
        signal ? { signal } : undefined,
      );
    }
  }
}
