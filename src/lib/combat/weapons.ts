/**
 * The weapons: what the hero (and a raider) can hold, and how the
 * renderers draw each (its model, rig.ts gear). The hero starts with the
 * Hades, the Sunward Bulwark and a bow; raiders drop their clubs,
 * which the hero can pick up and wear out (TotK durability: a club breaks
 * after so many blows; the sword never does).
 */

/** The models the hero shaders draw in a hand or on the back (rig gear: the weapon's w). */
export const MODEL = { none: 0, sword: 1, club: 2, spiked: 3, bone: 4 } as const;

export type WeaponKind = {
  readonly name: string;
  readonly model: number;
  readonly damage: number;     // hit points a plain swing deals
  readonly durability: number; // blows before it breaks (Infinity: never)
  readonly pace: number;       // swing speed × (heavier clubs swing slower)
  readonly info: string;       // the pouch's description
  readonly conductive?: boolean; // metallic gear attracts lightning during thunderstorms
};

/** Indices into WEAPONS. */
export const WEAPON = { hades: 0, club: 1, spiked: 2, bone: 3 } as const;

export const WEAPONS: readonly WeaponKind[] = [
  { name: 'Hades', model: MODEL.sword, damage: 12, durability: Infinity, pace: 1, conductive: true, info: 'The blade that seals the darkness. It never wears out.' },
  { name: 'Bramblewood Cudgel', model: MODEL.club, damage: 7, durability: 14, pace: 0.92, conductive: false, info: 'A crude club of wood. It swings fast and breaks soon.' },
  { name: 'Thornspike Mace', model: MODEL.spiked, damage: 11, durability: 18, pace: 0.9, conductive: true, info: 'A club studded with spikes. It bites harder than plain wood.' },
  { name: 'Boneshatter Maul', model: MODEL.bone, damage: 17, durability: 22, pace: 0.86, conductive: false, info: 'A heavy club of bone. The hardest hitting of the clubs, and the slowest.' },
];

/** One weapon carried: its kind and the blows it has left. */
export type Carried = { kind: number; wear: number };

/** The grip-to-tip length of a model (constants.ts HERO_SHAPE), for reach and the renderers' bounds. */
export function modelLength(model: number, sword: number, club: number): number {
  return model === MODEL.sword ? sword : model === MODEL.none ? 0 : club;
}

// ---------------------------------------------------------------------------------------------
// The rest of the inventory: shields, bows, armor and food. The hero starts with entry 0 of the first two
// (the Sunward Bulwark and the Larkwood Bow, which never wear out, like the Hades) and three Apples,
// and with no armor: its body is bare until a piece is found, dropped by raiders or won.

/** The shield models the hero shaders draw on the arm or the back (rig gear: the shield's w; 0 hides it). */
export const SHIELD_MODEL = { none: 0, sunward: 1, wooden: 2, wayfarer: 3, lid: 4, bonehide: 5 } as const;

/** The bow models the hero shaders draw (rig gear: the bow's w; 0 hides it). */
export const BOW_MODEL = { none: 0, larkwood: 1, crookwood: 2, ironridge: 3 } as const;

type ShieldKind = {
  readonly name: string;
  readonly model: number;
  readonly durability: number; // blows it guards before it breaks (Infinity: never)
  readonly push: number;       // × the push a guarded blow gives the hero (lower holds firmer)
  readonly info: string;
  readonly conductive?: boolean;
};

type BowKind = {
  readonly name: string;
  readonly model: number;
  readonly damage: number;     // × an arrow's damage
  readonly durability: number; // arrows it looses before it breaks (Infinity: never)
  readonly info: string;
  readonly conductive?: boolean;
};

/** The armor models the hero shaders draw on the body (dress.w in the hero uniform; 0: none worn). */
export const ARMOR_MODEL = { none: 0, emberhide: 1, frostscale: 2, duskplate: 3, aether: 4, storm: 5, terra: 6, tide: 7, sky: 8, shadowveil: 9, radiant: 10, abyssal: 11 } as const;

type ArmorKind = {
  readonly name: string;
  readonly model: number;      // ARMOR_MODEL: how it is drawn on the body, and the power it lends (combat/world.ts)
  readonly power: string;      // that power's name (the HUD and the pouch)
  readonly durability: number; // Infinity: armor never wears (it turns no blows; its power is what it gives)
  readonly info: string;       // {power}: the armor power's key, filled in by the pouch (InventoryScreen)
  readonly conductive?: boolean;
};

type FoodKind = {
  readonly name: string;
  readonly heal: number;       // quarters of a heart it restores
  readonly info: string;
};

/** Indices into SHIELDS, BOWS, ARMORS and FOODS. */
export const SHIELD = { sunward: 0, wooden: 1, wayfarer: 2, lid: 3, bonehide: 4 } as const;
export const BOW = { larkwood: 0, crookwood: 1, ironridge: 2 } as const;
export const ARMOR = { emberhide: 0, frostscale: 1, duskplate: 2, aether: 3, storm: 4, terra: 5, tide: 6, sky: 7, shadowveil: 8, radiant: 9, abyssal: 10 } as const;
export const FOOD = { apple: 0, shroom: 1, meat: 2, prime: 3 } as const;

export const SHIELDS: readonly ShieldKind[] = [
  { name: 'Sunward Bulwark', model: SHIELD_MODEL.sunward, durability: Infinity, push: 0.7, conductive: false, info: 'The hero\'s own shield. It never wears out and holds firm against a blow.' },
  { name: 'Oakwarden Shield', model: SHIELD_MODEL.wooden, durability: 16, push: 1, conductive: true, info: 'Planks bound with iron. Light, but it splinters after a few blows.' },
  { name: 'Wayfarer\'s Rondel', model: SHIELD_MODEL.wayfarer, durability: 24, push: 0.85, conductive: false, info: 'A round shield made for a long road. Sturdy enough.' },
  { name: 'Stewpot Lid', model: SHIELD_MODEL.lid, durability: 10, push: 1.4, conductive: true, info: 'Anything will do in a pinch. It dents fast, and a blow shoves you back.' },
  { name: 'Bonehide Targe', model: SHIELD_MODEL.bonehide, durability: 14, push: 1.15, conductive: false, info: 'A raider\'s shield of bone and hide.' },
];

export const BOWS: readonly BowKind[] = [
  { name: 'Larkwood Bow', model: BOW_MODEL.larkwood, damage: 1, durability: Infinity, conductive: false, info: 'The hero\'s own bow. It never wears out.' },
  { name: 'Crookwood Bow', model: BOW_MODEL.crookwood, damage: 0.7, durability: 18, conductive: false, info: 'A raider\'s bow. Weak, and soon spent.' },
  { name: 'Ironridge Warbow', model: BOW_MODEL.ironridge, damage: 1.4, durability: 30, conductive: true, info: 'A soldier\'s bow. It shoots harder, and wears out.' },
];

export const ARMORS: readonly ArmorKind[] = [
  { name: 'Emberhide Jerkin', model: ARMOR_MODEL.emberhide, power: 'Kindling', durability: Infinity, conductive: false, info: 'Horned hide and smouldering fur. Your blades and arrows set foes alight: they burn on, and the fire leaps to any foe beside them.' },
  { name: 'Frostscale Hauberk', model: ARMOR_MODEL.frostscale, power: 'Frostbite', durability: Infinity, conductive: true, info: 'Cold steel and rime-blue scale. A foe whose blow reaches you or your shield freezes solid, and your next hit shatters it for triple damage.' },
  { name: 'Duskplate Cuirass', model: ARMOR_MODEL.duskplate, power: 'Nightstalker', durability: Infinity, conductive: true, info: 'Black plate trimmed in gold. Foes see and hear you from a third as far, even at a sprint, and a sneakstrike fells any raider in one blow.' },
  { name: 'Aether Core Plate', model: ARMOR_MODEL.aether, power: 'Boundless', durability: Infinity, conductive: true, info: 'White and gold plate round a glowing core. Your stamina runs half as deep again, and climbing costs you less of it.' },
  { name: 'Stormcaller Mail', model: ARMOR_MODEL.storm, power: 'Stormcharge', durability: Infinity, conductive: true, info: 'Slate mail with crackling blue trim. Your charged attacks charge faster and hit harder.' },
  { name: 'Terra Titan Plate', model: ARMOR_MODEL.terra, power: '', durability: Infinity, conductive: true, info: 'Heavy stone-brown plate trimmed in moss. It is for looks alone, and lends no power.' },
  { name: 'Tide Strider Scale', model: ARMOR_MODEL.tide, power: 'Tideborn', durability: Infinity, conductive: false, info: 'Sea-green scale with wave trim. You swim faster, and swimming costs you less stamina.' },
  { name: 'Skysoarer Mantle', model: ARMOR_MODEL.sky, power: 'Windrider', durability: Infinity, conductive: false, info: 'A pale sky-cloth mantle and a plain circlet. Gliding drains less stamina, and you steer the glide more tightly.' },
  { name: 'Shadowveil Garb', model: ARMOR_MODEL.shadowveil, power: 'Veilwalk', durability: Infinity, conductive: false, info: 'Violet-black hooded leather with a pink-violet glow. Press {power} to plant a portal, then a second to link the pair and step between them.' },
  { name: 'Radiant Saint Vestment', model: ARMOR_MODEL.radiant, power: 'Dawnmend', durability: Infinity, conductive: false, info: 'Ivory and gold robe-plate under a glowing circlet. Out of combat, your hearts start mending after under four seconds, about a heart every three seconds.' },
  { name: 'Abyssal Vanguard Plate', model: ARMOR_MODEL.abyssal, power: 'Abyss Rift', durability: Infinity, conductive: true, info: 'Deep navy plate with teal glow seams. Press {power} to open an abyss rift and step into the illusion void within, vanishing from foes and from other players\' view.' },
];

/** True if any equipped weapon, shield, bow, or armor piece conducts lightning (-1 means empty). */
export function isConductiveGear(weaponKind: number, shieldKind: number, bowKind: number, armorKind: number): boolean {
  return Boolean(
    (weaponKind >= 0 && WEAPONS[weaponKind]?.conductive)
    || (shieldKind >= 0 && SHIELDS[shieldKind]?.conductive)
    || (bowKind >= 0 && BOWS[bowKind]?.conductive)
    || (armorKind >= 0 && ARMORS[armorKind]?.conductive),
  );
}

export const FOODS: readonly FoodKind[] = [
  { name: 'Apple', heal: 2, info: 'Crisp and sweet, fresh off the branch.' },
  { name: 'Hylian Shroom', heal: 2, info: 'A mushroom of the forest floor. Earthy, but it keeps you going.' },
  { name: 'Raw Meat', heal: 4, info: 'Raw and a little gamey, but it fills the belly.' },
  { name: 'Raw Prime Meat', heal: 8, info: 'A fine cut, even raw.' },
];

/** What an event's `a` holds for an item: its category's base plus its index (a weapon: its WEAPONS index itself). */
export const ITEM_CODE = { weapon: 0, shield: 100, bow: 200, food: 300, armor: 400 } as const;

/** The name of the item an event's code (ITEM_CODE + index) names. */
export function itemName(code: number): string {
  return code >= ITEM_CODE.armor ? ARMORS[code - ITEM_CODE.armor].name
    : code >= ITEM_CODE.food ? FOODS[code - ITEM_CODE.food].name
    : code >= ITEM_CODE.bow ? BOWS[code - ITEM_CODE.bow].name
      : code >= ITEM_CODE.shield ? SHIELDS[code - ITEM_CODE.shield].name
        : WEAPONS[code].name;
}
