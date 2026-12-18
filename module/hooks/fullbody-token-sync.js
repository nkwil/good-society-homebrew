/**
 * Full-body → token sync (VN-style scene tokens).
 *
 * When an actor (Major, Connection, or NPC) has `system.bio.fullBodyUrl`
 * set, its prototypeToken and every placed token across every scene show
 * that image instead of a circular portrait. The result on canvas is a
 * standing-character sprite against the scene background — a visual
 * novel scene rather than a dungeon grid.
 *
 * Opt-in by upload: the GM uploads a full-body image from the sheet, the
 * sync fires automatically. Clearing the image reverts the token to the
 * actor's canonical portrait (actor.img).
 *
 * Persona-aware: if an active persona has its own `tokenImageUrl`, that
 * still wins — persona swap keeps authority over the token for the
 * duration of the swap. When a persona is cleared, the sync picks up
 * fullBodyUrl again as the default.
 *
 * Single-writer: the sync runs only on the GM client, same pattern as
 * other cross-client writers (pendingChanges, rumour socket, cycle
 * dividers). Non-GM clients that mutate fullBodyUrl via the sheet rely
 * on Foundry's permission system — only the actor's owner can update
 * its system fields, and the GM client picks up the change and syncs.
 */

const CAST_TYPES = ['major-character', 'connection', 'npc'];

/** Does this actor currently want to show as a full-body sprite on
 * canvas? True only when the GM has flipped the toggle AND there's
 * an actual image to show. */
function isFullBodyMode(actor) {
  return !!(actor.system?.bio?.useFullBodyToken && actor.system?.bio?.fullBodyUrl);
}

/** Derive the token image an actor should display given its current
 * persona + fullBody state. Persona takes precedence (matches the
 * existing persona-swap contract); then the fullBody toggle; then
 * actor.img as the terminal fallback. */
function resolveTokenSrc(actor) {
  const persona = actor.system?.activePersona;
  if (persona?.tokenImageUrl) return persona.tokenImageUrl;
  if (isFullBodyMode(actor)) return actor.system.bio.fullBodyUrl;
  return actor.img;
}

/** Default scene-token shape for a standing character: 1 tile wide,
 * 2 tiles tall. Works on both gridded and gridless scenes (gridless
 * uses the width/height as scale factors against the base token
 * size). The ring is disabled so the sprite doesn't sit inside a
 * circle, and `fit: contain` preserves aspect ratio against the tall
 * aspect of a full-body image. */
function fullBodyTokenShape() {
  return {
    width: 1,
    height: 2,
    texture: { fit: 'contain' },
    ring: { enabled: false },
  };
}

/** Portrait-token shape (the default Foundry token appearance): one
 * tile square, cover-fit, ring enabled. Used when reverting from a
 * full-body sprite back to the actor's portrait. */
function portraitTokenShape() {
  return {
    width: 1,
    height: 1,
    texture: { fit: 'cover' },
    ring: { enabled: true },
  };
}

/** Update the actor's prototype token (the template every new placed
 * token is spawned from) to match its current full-body state. */
async function syncPrototypeToken(actor) {
  const src = resolveTokenSrc(actor);
  const shape = isFullBodyMode(actor) ? fullBodyTokenShape() : portraitTokenShape();
  await actor.update({
    'prototypeToken.texture.src': src,
    'prototypeToken.width':  shape.width,
    'prototypeToken.height': shape.height,
    'prototypeToken.texture.fit': shape.texture.fit,
    'prototypeToken.ring.enabled': shape.ring.enabled,
  });
}

/** Update every placed token of this actor across every scene. Scenes
 * that hold no tokens for this actor are skipped. */
async function syncPlacedTokens(actor) {
  const src = resolveTokenSrc(actor);
  const shape = isFullBodyMode(actor) ? fullBodyTokenShape() : portraitTokenShape();
  for (const scene of game.scenes ?? []) {
    const tokens = scene.tokens.filter(t => t.actorId === actor.id);
    if (tokens.length === 0) continue;
    try {
      await scene.updateEmbeddedDocuments('Token', tokens.map(t => ({
        _id: t.id,
        'texture.src': src,
        width:  shape.width,
        height: shape.height,
        'texture.fit': shape.texture.fit,
        'ring.enabled': shape.ring.enabled,
      })));
    } catch (err) {
      console.warn(`GS | fullbody token sync failed for scene ${scene.id}:`, err);
    }
  }
}

/** Main entry: push the actor's current full-body state onto its
 * prototype and every placed token. Safe to call from any client — the
 * hook wrapper gates on GM, this function assumes the caller already
 * owns the write. */
export async function syncFullBodyToToken(actor) {
  if (!actor || !CAST_TYPES.includes(actor.type)) return;
  await syncPrototypeToken(actor);
  await syncPlacedTokens(actor);
}

/** Register the GM-only updateActor hook that picks up fullBodyUrl
 * changes and routes them through the sync. Called from
 * good-society.js inside Hooks.once('ready'). */
export function register() {
  Hooks.on('updateActor', async (actor, changes /*, options, userId */) => {
    if (!game.user?.isGM) return;
    if (!CAST_TYPES.includes(actor.type)) return;
    // Trigger when the toggle flips OR when the full-body image is
    // (re)uploaded while the toggle is on. Any other sheet save
    // (desire, backstory, resolve pips) would otherwise churn every
    // placed token on every scene.
    const toggleChanged = foundry.utils.getProperty(changes, 'system.bio.useFullBodyToken');
    const urlChanged    = foundry.utils.getProperty(changes, 'system.bio.fullBodyUrl');
    if (toggleChanged === undefined && urlChanged === undefined) return;
    try { await syncFullBodyToToken(actor); }
    catch (err) { console.warn('GS | fullbody sync (updateActor) failed:', err); }
  });
}
