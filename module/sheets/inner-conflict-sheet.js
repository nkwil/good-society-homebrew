import { postCompletionCard } from '../helpers/chat-cards.js';
import { viewerOwns } from '../helpers/player-preview.js';

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

export class InnerConflictSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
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
    classes: ['good-society', 'sheet', 'item', 'inner-conflict'],
    position: { width: 540, height: 'auto' },
    window: { contentClasses: ['gs-item-sheet', 'gs-item-sheet--inner-conflict'] },
    // Persist native input changes (item name + leftLabel/rightLabel inside
    // the inner-conflict-grid partial). Without this, label edits don't save.
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      toggleBox: InnerConflictSheet.#toggleBox,
      reopenConflict: InnerConflictSheet.#reopenConflict,
    },
  };

  static PARTS = {
    main: {
      template: 'systems/good-society-homebrew/templates/items/inner-conflict.hbs',
    },
  };

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const sys = this.document.system;
    const leftCount = sys.leftBoxes.filter(Boolean).length;
    const rightCount = sys.rightBoxes.filter(Boolean).length;

    ctx.system = sys;
    ctx.document = this.document;
    ctx.itemId = this.document.id;
    ctx.leftLabel = sys.leftLabel;
    ctx.rightLabel = sys.rightLabel;
    ctx.leftBoxes = sys.leftBoxes;
    ctx.rightBoxes = sys.rightBoxes;
    ctx.completed = sys.completed;
    ctx.completedSide = sys.completedSide;
    ctx.leftCount = leftCount;
    ctx.rightCount = rightCount;
    ctx.totalCount = leftCount + rightCount;
    ctx.labelEditable = true;
    ctx.showPerSideCount = false;
    return ctx;
  }

  static async #toggleBox(event, target) {
    if (this.document.system.completed) return;
    const side = target.dataset.side;
    const index = parseInt(target.dataset.index, 10);
    const boxes = [...this.document.system[`${side}Boxes`]];
    boxes[index] = !boxes[index];

    const leftBoxes = side === 'left' ? boxes : [...this.document.system.leftBoxes];
    const rightBoxes = side === 'right' ? boxes : [...this.document.system.rightBoxes];
    const leftCount = leftBoxes.filter(Boolean).length;
    const rightCount = rightBoxes.filter(Boolean).length;
    const totalCount = leftCount + rightCount;

    const update = { [`system.${side}Boxes`]: boxes };

    // Completion: 6 total OR 5 on one side (homebrew rule, locked in §4)
    if (totalCount >= 6 || leftCount >= 5 || rightCount >= 5) {
      update['system.completed'] = true;
      update['system.completedSide'] = leftCount >= rightCount ? 'left' : 'right';
    }

    await this.document.update(update);

    // When completing, move ID from active → completed on the actor, then post card.
    if (update['system.completed']) {
      const actor = this.document.parent;
      if (actor) {
        const id = this.document.id;
        const activeIds = (actor.system.innerConflictsActiveIds ?? []).filter(i => i !== id);
        const completedIds = [...(actor.system.innerConflictsCompletedIds ?? []), id];
        await actor.update({
          'system.innerConflictsActiveIds': activeIds,
          'system.innerConflictsCompletedIds': completedIds,
        });
        await postCompletionCard({
          actor,
          conflict: this.document,
          resolvedSide: update['system.completedSide'],
        });
      }
    }
  }

  static async #reopenConflict() {
    await this.document.update({
      'system.completed': false,
      'system.completedSide': null,
    });
  }
}
