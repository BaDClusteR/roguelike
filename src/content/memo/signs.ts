import { depotContent } from "../depot";
import type { ItemTemplateId } from "../../sim/state/items";
import type { ObjectId } from "../../sim/script/types";
import type { TileTemplate } from "../../sim/templates";
import type { Sign } from "./types";

interface SignText extends Sign {
  /** A small "z" rises over the letter. */
  readonly asleep?: true;
  readonly meaning: string;
}

interface SignGroupText {
  readonly title: string;
  readonly signs: readonly SignText[];
}

// Signs of things come from their templates, so the legend never disagrees with the map.
function sign(glyph: Sign | undefined, meaning: string): SignText {
  if (!glyph) {
    throw new Error(`Nothing on the map looks like "${meaning}"`);
  }
  return { ch: glyph.ch, fg: glyph.fg, meaning };
}

const item = (id: ItemTemplateId, meaning: string) =>
  sign((depotContent.items as Partial<Record<string, { glyph: Sign }>>)[id]?.glyph, meaning);
const object = (id: ObjectId, meaning: string) =>
  sign((depotContent.objects as Partial<Record<string, { glyph?: Sign }>>)[id]?.glyph, meaning);
function tile(id: string, meaning: string): SignText {
  const template = depotContent.tiles.find((entry) => entry.id === id);
  const pool = (template as TileTemplate | undefined)?.pool;
  return {
    ...sign(template?.glyph, meaning),
    ...(pool ? { bg: pool } : {}),
  };
}

/** Columns of the legend, from left to right. */
const columns: readonly (readonly SignGroupText[])[] = [
  [
    {
      title: "Кто",
      signs: [
        { ch: "@", fg: "hero", meaning: "вы" },
        { ch: "b", fg: "hostile", meaning: "нападёт" },
        { ch: "s", fg: "neutral", meaning: "первым не тронет" },
        { ch: "В", fg: "ok", meaning: "ваш спутник" },
        { ch: "b", fg: "lurk", meaning: "кто-то в темноте" },
        { ch: "b", fg: "hostile", meaning: "спит", asleep: true },
        { ch: "?", fg: "dim", meaning: "шум, не видно чей" },
        { ch: "?", fg: "alarmLight", meaning: "чей-то рёв" },
        { ch: "!", fg: "warn", meaning: "сюда сейчас ударят" },
        { ch: "ø", fg: "danger", meaning: "мина, зелёная — ваша" },
      ],
    },
    {
      title: "Останки",
      signs: [
        { ch: "†", fg: "corpseLoot", meaning: "есть что взять" },
        { ch: "†", fg: "corpse", meaning: "уже обыскано" },
        { ch: "†", fg: "soot", meaning: "обгорели" },
        { ch: "†", fg: "skeleton", meaning: "давно лежат" },
        { ch: "&", fg: "wreck", meaning: "обломки машины" },
      ],
    },
  ],
  [
    {
      title: "Место",
      signs: [
        { ch: "═", fg: "wall", meaning: "стена" },
        { ch: "═", fg: "metal", meaning: "тонкая перегородка" },
        tile("tile.closedDoor", "закрытая дверь"),
        { ch: "+", fg: "warn", meaning: "заперта" },
        { ch: "+", fg: "badgeLock", meaning: "нужен пропуск" },
        { ch: "+", fg: "powerOff", meaning: "нет питания" },
        tile("tile.openDoor", "открытая дверь"),
        { ch: ">", fg: "item", meaning: "спуск, < — подъём" },
        { ch: "↗", fg: "item", meaning: "на большую карту" },
        tile("tile.rubble", "завал"),
        tile("tile.debris", "обломки, идти дольше"),
        tile("tile.traceBarricade", "баррикада, ломается"),
        tile("tile.puddle", "вода, шаги громче"),
        tile("tile.campfire", "костёр"),
        { ch: "▄", fg: "fixturePlan", meaning: "схема этажа, щит" },
        tile("tile.couch", "кушетка, можно спать"),
        object("object.surveillanceCamera", "камера"),
        object("object.explosiveBarrel", "может взорваться"),
      ],
    },
  ],
  [
    {
      title: "Обстановка",
      signs: [
        { ch: "¤", fg: "tech", meaning: "терминал" },
        { ch: "╤", fg: "tech", meaning: "рубильник, замок" },
        tile("tile.serverRack", "серверы, приборы"),
        object("object.staffLocker", "шкафчик"),
        object("object.unusedLocker", "заперт"),
        object("object.staffSafe", "сейф или ящик"),
        object("object.bed", "кровать, куча вещей"),
      ],
    },
    {
      title: "Вещи",
      signs: [
        item("item.pistol", "стрелковое оружие"),
        item("item.knife", "нож, инструменты"),
        item("item.vest", "броня"),
        item("item.ammo", "патроны, свёрток"),
        item("item.medkit", "лекарства"),
        item("item.cannedFood", "еда"),
        item("item.token", "жетоны"),
        item("item.fieldNote", "записка или КПК"),
        item("item.staffBadge", "пропуск"),
      ],
    },
  ],
];

const texts: Record<string, string> = {};

export interface SignRow extends Sign {
  readonly asleep?: true;
  readonly key: string;
}

export interface SignGroup {
  readonly titleKey: string;
  readonly signs: readonly SignRow[];
}

export const signColumns: readonly (readonly SignGroup[])[] = columns.map((groups, column) =>
  groups.map(({ title, signs }, index) => {
    const titleKey = `sign.${column + 1}.${index + 1}`;
    texts[titleKey] = title;
    return {
      titleKey,
      signs: signs.map(({ ch, fg, meaning, asleep }, row) => {
        const key = `${titleKey}.${row + 1}`;
        texts[key] = meaning;
        return { ch, fg, key, ...(asleep && { asleep }) };
      }),
    };
  }),
);

export const signTexts: Readonly<Record<string, string>> = texts;
