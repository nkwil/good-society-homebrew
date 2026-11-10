# Changelog

All notable changes to **Good Society (Homebrew)** will be documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/) loosely; the
project follows semantic versioning where it makes sense for a Foundry
system.

## [0.1.42] — 2026-11-09

> Versions 0.1.1–0.1.41 were released without changelog entries; this file
> resumes here.

### Added

- **Player Preview** — the GM can view the world as a specific player without
  logging out. GM Tools → "View as a player…", pick a player, and every system
  surface re-renders from their point of view: GM-only tools and content
  disappear, the player sidebar filter applies, and sheets they don't own go
  read-only. A banner names who you're viewing as; click it or press Escape to
  return. Preview state is per-client and in-memory, so a reload always returns
  you to being the GM.

  Internally this separates three things that were all previously
  `game.user.isGM`: **authority** (write guards — unchanged, so the GM client
  keeps servicing player socket requests while previewing), **presentation**
  (`showsGmUi()`), and **ownership** (`viewerOwns()` / `effectiveUser()`).
  See CLAUDE.md §15 and the two new §16 anti-patterns.

### Fixed

- Journal entries were unreadable with the Foundry chrome theme on. Foundry
  paints the journal reading pane from `var(--background)`, which is near-black
  on any client not using Foundry's light colour scheme, while the chrome theme
  supplied dark-brown ink — dark on dark. The journal sheet is now painted in
  house parchment explicitly, independent of the client's colour scheme.
  Archived themed content (letters, monologues) keeps its own palette.
- Icon-only buttons in framed windows rendered as empty boxes. The generic
  chrome button rule overrode Font Awesome's font on buttons that carry the
  icon class themselves (the journal sidebar's search / view / paging
  controls). The glyph font is now restored from Font Awesome's own variables.
- Active conditions could not be removed from a Major's dossier. The handler
  existed but no button was ever wired to it; a GM-only × now appears on
  condition chips, matching the reputation-tag gesture.
- Impressions could not be removed from a Connection's dossier. Same cause —
  the handler survived the dossier refactor but its control did not. A
  `remove` action now sits beside `edit` on each impression card.

## [0.1.0] — 2026-05-08 — initial release

First public release, covering Sessions B-0 through B-12. Foundry **v13**
only. Three optional module dependencies (Sequencer, JB2A) for VFX —
the system degrades to chat-only output if absent.

### Highlights

- Full Good Society character sheet (Major / Connection / Family / NPC)
  with public/private tab structure, persistent token & cycle strip,
  and per-field visibility flags.
- Persona system: each Major (and optionally Connection / NPC) has any
  number of personas with their own portraits, token images, names, and
  visibility overrides. Switching persona updates every placed token of
  the actor across all scenes.
- Five Item types (reputation tag, reputation condition, inner conflict,
  magic/skill, backstory action) with their own minimal sheets.
- Magic / Skills cast pipeline that fires on-screen Sequencer + JB2A
  effects, posts a chat card, and optionally swaps personas.

### Apps and surfaces

- **Public Info Dashboard** — communal facilitator surface listing every
  Major. Now includes reputation tag chips and active condition badges.
- **My Characters Dock** — persistent left-rail dock listing the
  player's owned Majors and Connections with quick speak-as access.
- **Cycle Phase HUD** — top-of-canvas strip rendering the canonical
  8-position cycle (Novel, Reputation, Rumour & Scandal, Epistolary,
  Novel², Reputation², Epistolary², Upkeep) per rulebook p.112.
  Final-cycle GM toggle skips Rumour & Scandal and the second Reputation
  per p.114-115; the second Epistolary becomes the epilogue.
- **Upkeep Wizard + Roster** — six-step per-Major modal for the Upkeep
  phase plus a GM Roster view tracking everyone's progress. Step 5
  shows the per-cycle reputation review (tags gained / removed since
  last upkeep).
- **Reputation Phase Wizard (GM + Player)** — round-robin facilitator
  modal plus per-player wizards mirroring the GM's view in real time.
  Both wizards listen to the same actor data and re-render on tag /
  condition changes.
- **Rumour & Scandal Wizard + Board** — player-driven round-robin per
  rulebook p.126-128, with state machine (unspread → spread → used,
  unspread → fading → faded). Spreading deducts 1 resolve from the
  player's Major Character. Board persists across phases for spending
  the attached resolve token during play.
- **Letter Composer** — themed Epistolary phase compose window with
  live preview, draft auto-save, recipient picker, and journal archive
  on send.
- **Event Timeline** — in-fiction calendar with stage-based bucketing
  (Coming Soon → Today → Past). The GM promotes events with optional
  Foundry Scene linkage; players see public events automatically.
- **Actions You Can Take** cheat sheet — rulebook-cited reference for
  resolve-token spending, accessible from the Major sheet's persistent
  strip and from the speaking-as bar.
- **Session Log** — auto-tracks tag/condition changes, monologues,
  persona swaps, phase transitions; the GM can preview and save the
  generated log to a journal entry at session end.
- **Chat-card system** — six themed variants (system, in-character,
  monologue, completion, persona switch, letter) with persona-aware
  brand colors and historic theme persistence via flags.
- **GM tools** — Bulk Permissions Panel, NPC Organizer, Reveal Control
  popovers, Condition Picker (fires when a Major hits 3 tags of one
  polarity).
- **Tooltip system** — every section header with `data-tooltip-key`
  gets an automatic `?` hover tooltip from a single localization key.
- **Foundry chrome theme** — opt-in body class that re-styles Foundry's
  surrounding chrome (chat log, sidebar, scene navigation, default form
  controls) to match the antique parchment palette.

### Notes

- This is a homebrew variant. It diverges from canonical Good Society in
  these documented ways: Family is an Actor (not an Item); per-field
  visibility (not per-sheet); inner conflict completes at 6 boxes total
  OR 5 on one side; Magic/Skills produce VFX; Adventurer Sentiment is
  flavor text only; spreading a rumour costs the player 1 resolve from
  their MC (rulebook uses general supply).
- Twelve character themes ship out of the box — six Major themes (rose,
  roger, mags, avril, dixon, clayton), five Connection variants, and
  one NPC theme that inherits the house style.
- The boilerplate scaffolding from the parent fork has been removed.
- No bundled compendium content. Players bring their own characters;
  the system is a blank shell at install time.
