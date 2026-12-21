import {skillChoices} from '../actor/custom-skills.mjs';
import {usesPL,manualRadius} from '../actor/perk-radius-rules.mjs';
const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

import {
  ASHDOM_SKILLS,
  ASHDOM_ITEM_TAXONOMY,
  ASHDOM_ITEM_DESTINATIONS,
  ASHDOM_ITEM_RARITIES,
  ASHDOM_RARITY_ITEM_TYPES
} from "../config.mjs";

function optionMap(values) {
  return Object.fromEntries([...values].sort((a, b) => a.localeCompare(b)).map(value => [value, value]));
}

export class AshdomItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["ashdom", "ashdom-item-sheet"],
    tag: "form",
    position: { width: 620, height: 680 },
    form: {
      closeOnSubmit: false,
      submitOnChange: true,
      handler: AshdomItemSheet.#onSubmitForm
    }
  };

  static PARTS = {
    form: { template: "systems/ashdom/templates/item/item-sheet.html" }
  };

  async _preRender(context, options) {
    if (this.rendered) this._captureEditorState();
    await super._preRender(context, options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this._restoreEditorState();

    for (const eventName of ["input", "change"]) {
      this.element.addEventListener(
        eventName,
        () => this._captureEditorState(),
        { capture: true }
      );
    }

    this.element.querySelectorAll('input[type="number"]:not([readonly])')
      .forEach(input => {
        input.addEventListener("focus", () => {
          if (this._restoringEditorFocus) return;
          requestAnimationFrame(() => {
            if (document.activeElement === input) input.select();
          });
        });
      });
  }

  _captureEditorState() {
    const editor = this.element.querySelector(".ashdom-item-editor");
    const windowContent = this.element.closest(".window-content");
    if (editor) this._editorScrollTop = editor.scrollTop;
    if (windowContent) this._windowContentScrollTop = windowContent.scrollTop;

    const active = document.activeElement;
    if (!(active instanceof HTMLInputElement) || !this.element.contains(active)) return;
    if (!active.name) return;

    this._focusedEditorField = active.name;
    this._restoreEditorFocusPending = true;
  }

  _restoreEditorState() {
    const restore = () => {
      if (!this.element?.isConnected) return;
      const editor = this.element.querySelector(".ashdom-item-editor");
      const windowContent = this.element.closest(".window-content");
      if (editor && Number.isFinite(this._editorScrollTop)) {
        editor.scrollTop = this._editorScrollTop;
      }
      if (windowContent && Number.isFinite(this._windowContentScrollTop)) {
        windowContent.scrollTop = this._windowContentScrollTop;
      }

      if (!this._restoreEditorFocusPending || !this._focusedEditorField) return;
      const input = Array.from(this.element.querySelectorAll("input[name]"))
        .find(element => element.name === this._focusedEditorField);

      this._restoreEditorFocusPending = false;
      if (!input || input.disabled || input.readOnly) return;

      this._restoringEditorFocus = true;
      input.focus({ preventScroll: true });
      if (input.type === "number") input.select();
      this._restoringEditorFocus = false;
    };

    restore();
    requestAnimationFrame(restore);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.item = this.item;
    context.system = this.item.system;
    if(this.item.type==='perk')context.system={...this.item.system.toObject(),radius:manualRadius({...this.item.system.toObject(),name:this.item.name}),radiusUsePL:usesPL(this.item.system)};
    if (this.item.type === "vehicle" && this.item.system.category === "Sea Vehicle") {
      context.system = { ...this.item.system.toObject(), category: "Sea Vehicles" };
    }
    context.itemTypeLabel = game.i18n.localize(`TYPES.Item.${this.item.type}`);
    context.isWeapon = this.item.type === "weapon";
    context.isDisease = this.item.type === "disease";
    context.isArmor = this.item.type === "armor";
    context.isPerk = this.item.type === "perk";
    context.isSkillSpec = this.item.type === "skillSpec";
    context.isGear = this.item.type === "gear";
    context.isConsumable = this.item.type === "consumable";
    context.isMod = this.item.type === "mod";
    context.isVehicle = this.item.type === "vehicle";
    context.isVehicleMod = this.item.type === "vehicleMod";
    context.isRobotBody = this.item.type === "robotPart" &&
      String(this.item.system.category ?? "").trim().toLocaleLowerCase() === "body";
    context.hasRarity = ASHDOM_RARITY_ITEM_TYPES.includes(this.item.type);
    context.hasValue = context.hasRarity;
    context.rarityChoices = ASHDOM_ITEM_RARITIES;
    const destinations = ASHDOM_ITEM_DESTINATIONS[this.item.type] ?? [];
    context.isInventoryType = destinations.includes("inventory");
    context.isGeneralInventoryType = context.isInventoryType &&
      !["weapon", "armor"].includes(this.item.type);
    context.skillChoices = skillChoices([this.item.system.skill]);
    context.damageTypes = {
      "": "", Normal: "Normal", Laser: "Laser", Fire: "Fire", Plasma: "Plasma",
      Explosive: "Explosive", Poison: "Poison", True: "True"
    };
    context.perkTypes = {
      Background: "Background", Bestiary: "Bestiary", FORMULA: "FORMULA", Mutation: "Mutation",
      Racial: "Racial", Roleplay: "Roleplay", "Skill Spec": "Skill Spec", Trait: "Trait"
    };
    context.conditions = { Pristine: "Pristine", Broken: "Broken" };

    const taxonomy = ASHDOM_ITEM_TAXONOMY[this.item.type] ?? {};
    const category = String(this.item.system.category || "");
    const subcategory = String(this.item.system.subcategory || "");
    const subcategories = taxonomy[category];
    const specializations = subcategories && typeof subcategories === "object"
      ? subcategories[subcategory]
      : null;

    context.hasTaxonomy = Object.keys(taxonomy).length > 0;
    context.categoryChoices = optionMap(Object.keys(taxonomy));
    context.subcategoryChoices = optionMap(
      subcategories && typeof subcategories === "object" ? Object.keys(subcategories) : []
    );
    context.specializationChoices = optionMap(
      specializations && typeof specializations === "object" ? Object.keys(specializations) : []
    );
    context.hasSubcategories = Object.keys(context.subcategoryChoices).length > 0;
    // World items remain authorable; actor-owned choices follow that actor's supplement.
    // Preserve existing selections when the supplement is turned off.
    if (this.item.actor && !this.item.actor.system.settings?.supplements?.survivors &&
        this.item.system.specialization !== "Cryo Weapons") {
      delete context.specializationChoices["Cryo Weapons"];
    }
    context.hasSpecializations = Object.keys(context.specializationChoices).length > 0;
    return context;
  }

  static async #onSubmitForm(event, form, formData) {
    await this.item.update(formData.object);
  }
}

