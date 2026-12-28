import type { Translator } from "../../i18n";
import { itemPictureRows } from "../item-picture";
import { objectAt } from "../../sim/commands/interact";
import { chebyshevDistance, distanceSquared } from "../../sim/core/geometry";
import type { Point } from "../../sim/core/geometry";
import { cellIndex, isInBounds } from "../../sim/core/grid";
import { hashString } from "../../sim/core/hash";
import type { EntityId, TemplateId } from "../../sim/core/ids";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import { talkTarget } from "../../sim/dialog/dialog";
import type { Game } from "../../sim/game";
import { activityOf } from "../../sim/rules/activity";
import { badgeHolders, isOwnBadge, issuedBadge, localBadge } from "../../sim/rules/badge";
import { effectiveStats, hasPerk, maximumHealth } from "../../sim/rules/combat";
import { corpseAt } from "../../sim/rules/corpses";
import { itemSlot, itemsOnFloor, itemWeight, slotItem } from "../../sim/rules/items";
import { bedAt } from "../../sim/rules/rest";
import { doorAt, exitAt, tileAt } from "../../sim/rules/terrain";
import { woundsOf } from "../../sim/rules/wounds";
import { yearsAbandoned } from "../../sim/world/aging";
import {
  conditionOf,
  paintOf,
  rustedPicture,
  rustOf,
  rustWords,
  uselessWords,
} from "../rusted-picture";
import type { ItemInstance } from "../../sim/state/items";
import type { StaffRef } from "../../sim/world/traces";
import type { Attribute } from "../../sim/state/progression";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { Entity } from "../../sim/state/state";
import type { ContentRegistry, ItemTemplate, Look } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { terminalAt } from "../../sim/terminal/terminal";
import {
  facilityRoomAt,
  isRoomLightCircuit,
  MAIN_CIRCUIT,
  powered,
  type Powered,
} from "../../sim/world/facility";
import { scheduleCells, scheduledAtTime } from "../../sim/world/schedule";
import type { Door, ExitKind } from "../../sim/world/world";
import { bloodFacing, BLOOD_POOL_MIN } from "../../sim/state/blood";
import { conditionKey, intentionOf } from "../creature-facts";
import { rememberedPowerChange } from "../../sim/world/power-memory";
import { activeFlares } from "../../sim/rules/flares";
import { smokeField } from "../../sim/rules/smoke";
import {
  leverChangeKey,
  powerChangeColor,
  powerDescription,
  powerDeviceName,
} from "../facility-power";
import { leverDoorChanges } from "../../sim/rules/levers";
import { heads } from "../../content/looks/faces";
import { faceTones } from "../portraits";
import { pictureFrame } from "../fixture-light";
import { wearing } from "../worn";
import { lockerOwner } from "../script-text";
import { disarmBlastChance, disarmChance, knowsMine, mineAt } from "../../sim/rules/ordnance";
import type { LaidMine } from "../../sim/rules/ordnance";
import type { ColorId } from "../terminal";
import { isColorId } from "../theme";
import { healthColor } from "../widgets/bar";
import { badgeCard } from "./badge-screen";
import type { LookAction, LookCard, LookLine } from "./look-card";

export interface LookContext {
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly isThreat: (id: EntityId) => boolean;
  /** The keyboard cursor can also examine the cell under the hero. */
  readonly inspecting: boolean;
  readonly hovering?: boolean;
  /** Where the moving pictures are in their round; without it they stand still. */
  readonly phase?: number;
}

export interface LookResult {
  readonly card: LookCard;
  /** How long the mouse has to rest on the cell, in milliseconds. */
  readonly wait: number;
}

const SOON = 180;
// Furniture waits longer, so a mouse that crosses a room does not wake it up.
const LATER = 420;

type Body = DeepReadonly<Entity>;

export function attachedBadgeItem(content: ContentRegistry, owner: Body) {
  return owner.inventory?.items.find((item) => isOwnBadge(content, owner, item));
}

/** The card for a cell: only what the hero can see there. */
export function lookAt(context: LookContext, point: Point): LookResult | undefined {
  const { game, content, text, inspecting } = context;
  const { location, core } = game.state;
  if (!isInBounds(location, point) || location.id === core.world?.overworld) {
    return;
  }
  const at = (entity: Body) => !!entity.position && distanceSquared(entity.position, point) === 0;
  const fuse =
    game.inSight(point) &&
    Object.values(location.scheduled ?? {}).find(
      ({ position }) => distanceSquared(position, point) === 0,
    );
  if (fuse) {
    return { card: fuseCard(context, fuse.at), wait: 0 };
  }
  if (game.silhouetteAt(point)) {
    return { card: shadowCard(context, point), wait: SOON };
  }
  const index = cellIndex(point, location.width);
  if (!game.isVisible(point)) {
    const memory = location.rememberedPower?.[index];
    if (memory) {
      const name =
        powerDeviceName(content, memory) ??
        content.tiles[location.rememberedTiles?.[index] ?? location.tiles[index]!]?.nameKey;
      const change = rememberedPowerChange(location, core.world, memory);
      return {
        card: {
          lines: [
            ...(name ? [title(context, name)] : []),
            { text: powerDescription(text, memory.circuit, change), tone: "dim" },
          ],
        },
        wait: LATER,
      };
    }
    const moved = leverDoorChanges(content, location).get(index);
    return moved === undefined
      ? undefined
      : {
          card: {
            lines: [{ text: text.t(leverChangeKey(moved)), tone: powerChangeColor(moved) }],
          },
          wait: LATER,
        };
  }
  const id = game.actorAt(point);
  const actor = id === undefined ? undefined : location.entities[id];
  const overHero = id === core.playerId;
  if (actor && !overHero) {
    return { card: creatureCard(context, actor, point), wait: SOON };
  }
  if (
    activeFlares(content, location, core.time).some(
      ({ position }) => distanceSquared(position, point) === 0,
    )
  ) {
    return {
      card: { lines: [{ text: text.t("ui.world.surface.flare"), tone: "flareLight" }] },
      wait: SOON,
    };
  }
  const mine = location.mines && mineAt(location, point)?.mine;
  if (mine && knowsMine(core.playerId, mine) && (!overHero || inspecting)) {
    return { card: mineCard(context, mine, point), wait: SOON };
  }
  const floor = itemsOnFloor(location, point);
  const loose = floor.find(
    (item) => item.templateId === content.traces?.materials.badge && item.staff,
  );
  const remains = content.traces?.materials.remains;
  const owner = Object.values(location.entities).find(
    (entity) => entity.object === remains && entity.staff && at(entity),
  );
  const corpse = corpseAt(location, point)?.corpse;
  const attached = (owner && attachedBadgeItem(content, owner)) ?? loose;
  const badge = attached && badgeCard(game, content, text, attached);
  if (badge && (owner || corpse)) {
    // The container owns the badge, but only the corpse records age and burns.
    const nameKey = remains && content.objects?.[remains]?.nameKey;
    const card = remainsCard(
      context,
      point,
      {
        ...(nameKey ? { nameKey } : {}),
        ...(attached.staff ? { staff: attached.staff } : {}),
        ...owner,
        ...corpse,
      },
      floor.filter((item) => item !== loose),
    );
    return {
      card: { ...card, badge },
      wait: SOON,
    };
  }
  if (badge) {
    return { card: { lines: [], badge }, wait: SOON };
  }
  if (actor && (!inspecting || context.hovering)) {
    const look = actor.templateId ? content.looks?.creatures[actor.templateId] : undefined;
    const name = creatureTemplate(content, actor.templateId)?.nameKey ?? "creature.unknown.name";
    return {
      card: {
        ...clothed(context, actor, look || undefined, portrait(context, look)),
        lines: [title(context, name), ...story(context, look?.lines, "player")],
      },
      wait: SOON,
    };
  }
  if (floor.length > 1) {
    return { card: pileCard(context, floor, point), wait: SOON };
  }
  if (corpse) {
    return { card: remainsCard(context, point, corpse, floor), wait: SOON };
  }
  if (floor[0]) {
    const card = itemCard(context, floor[0], point);
    return card && { card, wait: SOON };
  }
  if (exitAt(location, point)) {
    return { card: exitCard(context, point), wait: SOON };
  }
  const fixture = objectAt(location, point);
  if (fixture) {
    const card = fixtureCard(context, fixture, point);
    return card && { card, wait: card.strip ? SOON : LATER };
  }
  const card = doorAt(location, point) ? doorCard(context, point) : tileCard(context, point);
  if (card) {
    return { card, wait: card.strip ? SOON : LATER };
  }
  if (inspecting && tileAt(content, location, point)?.stainSurface === "floor") {
    const stain = bloodFacing(location.blood?.[index], point, heroOf(context)?.position);
    if (stain) {
      const size = stain.amount >= BLOOD_POOL_MIN ? "pool" : stain.amount === 1 ? "drop" : "drops";
      const kind = stain.scorched && size !== "pool" ? "residue" : size;
      return {
        card: { ...pictured(context, size), lines: [title(context, "look.blood." + kind)] },
        wait: 0,
      };
    }
  }
  return;
}

/* Parts */

function heroOf({ game }: LookContext): Body | undefined {
  return game.state.location.entities[game.state.core.playerId];
}

function distanceTo(context: LookContext, point: Point): number {
  const position = heroOf(context)?.position;
  return position ? chebyshevDistance(position, point) : Infinity;
}

function action(
  { text }: LookContext,
  available: boolean,
  name: string,
  key = "E",
  ...more: readonly LookAction[]
): Pick<LookCard, "actions"> {
  const actions = [...(available ? [{ key, label: text.t(`look.action.${name}`) }] : []), ...more];
  return actions.length ? { actions } : {};
}

/** A thing that takes a skill: shows which one, and whether the hero has enough of it. */
function demanding(
  context: LookContext,
  key: string,
  name: string,
  attribute: Attribute,
  need: number,
  enough?: boolean,
): LookAction {
  const { content, text } = context;
  const hero = heroOf(context);
  const have = hero ? effectiveStats(content, hero)[attribute] : 0;
  return {
    key,
    label: text.t(`look.action.${name}`),
    need: {
      label: text.t("ui.dialog.check", { name: `attribute.${attribute}`, minimum: need }),
      ...((enough ?? have >= need) ? {} : { lack: text.t("look.need.lack", { have }) }),
    },
  };
}

/** Breaking a locked door open with a shoulder. */
function forcing(context: LookContext, door: DeepReadonly<Door>, near: boolean): LookAction[] {
  const { content } = context;
  const hero = heroOf(context);
  const perk = content.perks?.find(({ rule }) => rule === "forceDoor");
  return hero && perk && near && door.locked && !door.badgeLock
    ? [
        demanding(
          context,
          "O",
          "force",
          perk.attribute,
          perk.threshold,
          hasPerk(content, hero, "forceDoor"),
        ),
      ]
    : [];
}

function pictured({ content }: LookContext, name: string | undefined): Pick<LookCard, "picture"> {
  const rows = name === undefined ? undefined : content.looks?.pictures[name];
  return rows ? { picture: { rows, tones: content.pictures?.tones ?? {} } } : {};
}

function moving(context: LookContext, names: readonly string[]): Pick<LookCard, "picture"> {
  const { picture } = pictured(context, pictureFrame(names, context.phase));
  return picture ? { picture: { ...picture, moving: true } } : {};
}

function portrait(context: LookContext, look: Look | undefined): Pick<LookCard, "picture"> {
  return look?.face
    ? { picture: { rows: heads[look.face.head], tones: faceTones(look.face) } }
    : look?.picture && look.frames?.length
      ? moving(context, [look.picture, ...look.frames])
      : pictured(context, look?.picture);
}

/** The words about a thing. The choice depends only on the place, so a table keeps its story. */
function story(
  { game, text }: LookContext,
  keys: readonly string[] | undefined,
  place: string,
): LookLine[] {
  const key = keys?.[hashString(`${game.state.location.id}/${place}`) % keys.length];
  return key ? [{ text: text.t(key), tone: "dim", spare: true }] : [];
}

const cellKey = ({ x, y }: Point) => `${x},${y}`;

function title({ text }: LookContext, key: string): LookLine {
  return { text: text.t(key), tone: "hero" };
}

function powerLine({ text }: LookContext, supply: Powered): LookLine {
  return {
    text:
      supply.circuit === MAIN_CIRCUIT
        ? text.t("command.noMainPower")
        : powerDescription(text, supply.circuit),
    tone: "powerOff",
  };
}

function hasPower({ game }: LookContext, supply: Powered | undefined): boolean {
  return powered(game.state.location, supply, game.state.core.world);
}

/* Creatures */

/** The portrait of somebody whose picture shows what they wear. */
function clothed(
  { content }: LookContext,
  entity: Body,
  look: Look | undefined,
  card: Pick<LookCard, "picture">,
): Pick<LookCard, "picture"> {
  return look?.dressed && card.picture ? { picture: wearing(content, entity, card.picture) } : card;
}

function creatureCard(context: LookContext, entity: Body, point: Point): LookCard {
  const { game, content, text, isThreat } = context;
  const { location, core } = game.state;
  const hero = heroOf(context);
  const hostile = isThreat(entity.id);
  const template = creatureTemplate(content, entity.templateId);
  const nameKey = template?.nameKey ?? "creature.unknown.name";
  const companion = entity.companion?.leaderId === core.playerId;
  const trained = hostile && !!hero && hasPerk(content, hero, "trainedEye");
  const intention = intentionOf(content, location, entity, trained ? hero : undefined);
  const surrendered = intention === "surrender";
  const activity = activityOf(content, entity, core.time, location);
  const duty = scheduledAtTime(content, entity, core.time);
  const onDuty =
    duty && scheduleCells(location, duty).some((cell) => distanceSquared(cell, point) === 0);
  const right =
    intention && !surrendered
      ? text.t(`ui.world.intent.${intention}`)
      : activity
        ? text.t(`ui.world.activity.${activity}`)
        : onDuty
          ? text.t(`ui.schedule.activity.${duty.activity}`)
          : undefined;
  const worn = attachedBadgeItem(content, entity);
  const badge = worn && badgeCard(game, content, text, worn);

  const lines: LookLine[] = [title(context, nameKey)];
  const hp = entity.health?.hp;
  const max = maximumHealth(content, entity);
  let health: LookCard["health"];
  if ((hostile || companion) && hp !== undefined && max !== undefined) {
    const condition = text.t(conditionKey(hp, max), { actor: { kind: "nounKey", key: nameKey } });
    const tone = healthColor(hp, max);
    const label = text.t("look.health", { hp, max });
    const exact = trained || companion;
    lines.push({ text: exact && badge ? `${condition} ${label}` : condition, tone });
    if (exact) {
      health = { hp, max, tone, label };
    }
  }
  const wounds = [...new Set(woundsOf(content, entity).map(({ profile }) => profile.hintKey))];
  if (wounds.length) {
    lines.push({ text: wounds.map((key) => text.t(key)).join(", "), tone: "warn" });
  }
  const held = slotItem(entity, "hand");
  const weapon = held && content.items?.[held.templateId];
  if (weapon) {
    lines.push({
      text: text.t("look.held", { item: text.t(weapon.nameKey).toLowerCase() }),
      tone: hostile && weapon.kind === "ranged" ? "warn" : "text",
    });
  }
  const look = entity.templateId && content.looks?.creatures[entity.templateId];
  lines.push(...story(context, look ? look.lines : undefined, `creature ${entity.id}`));

  const kind = surrendered
    ? ({ key: "surrender", tone: "neutral" } as const)
    : hostile
      ? ({ key: "threat", tone: "hostile" } as const)
      : companion
        ? ({ key: "companion", tone: "ok" } as const)
        : ({ key: entity.merchant ? "merchant" : "peaceful", tone: "neutral" } as const);
  // Someone with a badge has the face from the photo, whatever has happened to it since.
  const face = look && look.face && badge ? { ...look.face, ...parts(badge.badge) } : undefined;
  return {
    strip: {
      left: text.t(`look.strip.${kind.key}`),
      tone: kind.tone,
      ...(right ? { right } : {}),
      ...(kind.key === "threat" ? { loud: true as const } : {}),
    },
    ...clothed(
      context,
      entity,
      look || undefined,
      portrait(context, face ? { face } : look || undefined),
    ),
    lines,
    ...(health ? { health } : {}),
    ...(badge ? { badge } : {}),
    ...action(context, !!hero && !!talkTarget(game.state, content, hero, entity.id), "talk"),
  };
}

function parts({
  hair,
  skin,
  clothing,
}: Pick<NonNullable<Look["face"]>, "hair" | "skin" | "clothing">) {
  return { hair, skin, clothing };
}

function shadowCard(context: LookContext, point: Point): LookCard {
  const { text } = context;
  return {
    strip: {
      left: text.t("look.strip.unknown"),
      right: text.t("look.strip.tooDark"),
      tone: "dim",
    },
    ...pictured(context, "shadow"),
    lines: [
      title(context, "ui.world.silhouette"),
      ...story(context, ["look.shadow.1", "look.shadow.2"], cellKey(point)),
    ],
  };
}

/** What is left of the looks: the photo on the badge, or else the usual face of the template. */
function faceOfBody(
  { game, content }: LookContext,
  { templateId, staff }: { readonly templateId?: TemplateId; readonly staff?: StaffRef },
): Look["face"] {
  const photo = staff && issuedBadge(game.state, content, staff)?.badge;
  const face = templateId && content.looks?.creatures[templateId]?.face;
  return photo ? { head: face ? face.head : "short", ...parts(photo) } : face || undefined;
}

/** In the pictures of bodies "n" is the hair, "a" the skin and "w" the clothing. */
function dressed(
  { picture }: Pick<LookCard, "picture">,
  face: NonNullable<Look["face"]>,
): Pick<LookCard, "picture"> {
  const { h, s, c, x } = faceTones(face);
  const skin = face.head === "turned" ? x : s;
  return picture && h && c && skin
    ? { picture: { ...picture, tones: { ...picture.tones, n: h, a: skin, w: c } } }
    : {};
}

function remainsCard(
  context: LookContext,
  point: Point,
  body: {
    readonly templateId?: TemplateId;
    readonly staff?: StaffRef;
    readonly skeleton?: true;
    readonly charred?: true;
    readonly missingBadge?: true;
    /** For those who can no longer be told apart. */
    readonly nameKey?: string;
  },
  items: readonly Readonly<ItemInstance>[] = [],
): LookCard {
  const { content, text } = context;
  const template = creatureTemplate(content, body.templateId);
  const kind = template?.remains ?? "human";
  const face = kind === "human" ? faceOfBody(context, body) : undefined;
  const picture =
    kind === "machine"
      ? "brokenMachine"
      : body.skeleton
        ? face
          ? "bonesKnown"
          : "bones"
        : kind === "small"
          ? "carcass"
          : "body";
  const lines: LookLine[] = [
    title(context, template?.nameKey ?? body.nameKey ?? "creature.unknown.name"),
  ];
  const note = (key: string, tone: ColorId = "dim") => lines.push({ text: text.t(key), tone });
  if (body.charred) {
    note("look.remains.charred");
  }
  if (body.skeleton) {
    note("look.remains.skeleton");
  }
  if (body.missingBadge) {
    note("look.remains.noBadge");
  }
  const [item] = items;
  const nameKey = item && content.items?.[item.templateId]?.nameKey;
  if (nameKey) {
    lines.push({
      text:
        items.length > 1
          ? text.t("look.remains.items", { count: items.length })
          : text.t("look.remains.item", { item: text.t(nameKey).toLowerCase() }),
      tone: "item",
    });
  }
  return {
    strip: { left: text.t("look.strip.remains"), tone: "corpseLoot" },
    ...(face ? dressed(pictured(context, picture), face) : pictured(context, picture)),
    lines,
    ...action(context, distanceTo(context, point) <= 1, "search"),
  };
}

/* Things */

function itemKind(content: ContentRegistry, template: ItemTemplate, item: Readonly<ItemInstance>) {
  if (template.kind !== "misc") {
    return template.kind;
  }
  if (template.use) {
    return template.use.satiety ? "food" : "medicine";
  }
  if (item.readable) {
    return "paper";
  }
  if (template.light) {
    return "light";
  }
  if (template.throwable) {
    return "thrown";
  }
  const loads = Object.values(content.items ?? {}).some(
    (other) => other?.kind === "ranged" && other.weapon.ammo === template.id,
  );
  return loads ? "ammo" : "misc";
}

/** A number to compare two things of the same kind with. */
function merit(content: ContentRegistry, template: ItemTemplate): number | undefined {
  if (template.kind === "armor") {
    return template.protection;
  }
  if (template.kind === "misc") {
    return;
  }
  const [count, sides] = template.weapon.dice;
  const blast =
    template.kind === "ranged" ? content.items?.[template.weapon.ammo]?.explosion : undefined;
  return blast ? blast.damage : (count * (sides + 1)) / 2;
}

function countedName({ content, text }: LookContext, item: Readonly<ItemInstance>): string {
  const name = text.t(content.items?.[item.templateId]?.nameKey ?? item.templateId);
  return item.count > 1 ? text.t("look.item.count", { name, count: item.count }) : name;
}

function mineCard(context: LookContext, mine: DeepReadonly<LaidMine>, point: Point): LookCard {
  const { game, content, text } = context;
  const hero = heroOf(context);
  const own = mine.owner === game.state.core.playerId;
  const technique = hero ? (effectiveStats(content, hero).technique ?? 0) : 0;
  const lines: LookLine[] = [title(context, own ? "look.mine.own" : "look.mine")];
  if (own) {
    lines.push({ text: text.t("look.mine.own.about"), tone: "dim" });
  } else {
    const chance = disarmChance(technique, mine.age ?? 0);
    lines.push({ text: text.t("look.mine.chance", { chance }), tone: "text" });
    const worse = disarmBlastChance(technique, mine.tries ?? 0) >= 50;
    lines.push(
      mine.tries
        ? { text: text.t(worse ? "look.mine.touchy" : "look.mine.tried"), tone: "danger" }
        : { text: text.t("look.mine.about"), tone: "dim" },
    );
  }
  return {
    ...pictured(context, mine.templateId),
    lines,
    ...action(context, distanceTo(context, point) <= 1, "disarm"),
  };
}

function itemCard(
  context: LookContext,
  item: Readonly<ItemInstance>,
  point: Point,
): LookCard | undefined {
  const { content, text } = context;
  const template = content.items?.[item.templateId];
  if (!template) {
    return;
  }
  const hero = heroOf(context);
  const lines: LookLine[] = [];
  const name: LookLine = { text: countedName(context, item), tone: "hero" };
  if (template.kind === "misc") {
    const count = (hero?.inventory?.items ?? []).reduce(
      (sum, own) => sum + (own.templateId === item.templateId ? own.count : 0),
      0,
    );
    // A grenade or a mine says how it is first; a dead one says nothing else.
    const condition = conditionOf(text, template, item);
    const useless = uselessWords(text, template, item);
    lines.push(
      count
        ? { ...name, aside: { text: text.t("look.item.owned", { count }), tone: "dim" } }
        : name,
      ...(condition ? [{ text: condition.text, tone: condition.tone }] : []),
      useless
        ? { text: useless, tone: "danger" }
        : { text: text.t(template.descriptionKey), tone: "dim" },
    );
  } else {
    const slot = itemSlot(template);
    const worn = hero && slot && slotItem(hero, slot);
    const other = worn && content.items?.[worn.templateId];
    const mine = other && other.kind === template.kind ? merit(content, other) : undefined;
    const difference = mine === undefined ? 0 : (merit(content, template) ?? 0) - mine;
    lines.push(
      difference
        ? {
            ...name,
            aside: difference > 0 ? { text: "▲", tone: "ok" } : { text: "▼", tone: "warn" },
          }
        : name,
      { text: properties(context, template), tone: "text" },
      {
        text: other
          ? text.t(template.kind === "armor" ? "look.item.onBody" : "look.item.inHand", {
              item: text.t(other.nameKey).toLowerCase(),
            })
          : text.t(template.kind === "armor" ? "look.item.bare" : "look.item.fists"),
        tone: "dim",
      },
    );
    const condition = conditionOf(text, template, item);
    if (condition) {
      lines.push({ text: condition.text, tone: condition.tone });
    }
    const useless = uselessWords(text, template, item);
    const rust = useless ?? rustWords(text, template, item);
    if (rust) {
      lines.push({ text: rust, tone: useless ? "danger" : "warn" });
    }
  }
  const rows = itemPictureRows(content, item);
  return {
    strip: {
      left: text.t(`look.strip.item.${itemKind(content, template, item)}`),
      right: text.t("ui.inventory.kilograms", { value: itemWeight(content, item) / 1000 }),
      tone: "item",
    },
    ...(rows && {
      picture: rustedPicture(
        { rows, tones: content.pictures?.tones ?? {} },
        String(item.id),
        rustOf(item.age),
        paintOf(template),
      ),
    }),
    showcase: true,
    lines,
    ...action(context, distanceTo(context, point) === 0, "take", ","),
  };
}

function properties({ content, text }: LookContext, template: ItemTemplate): string {
  if (template.kind === "armor") {
    return text.t("look.item.protection", { value: template.protection });
  }
  if (template.kind === "misc") {
    return "";
  }
  const [count, sides] = template.weapon.dice;
  if (template.kind === "melee") {
    return text.t("look.item.damage", { value: text.t("ui.inventory.dice", { count, sides }) });
  }
  const { ammo, range, capacity } = template.weapon;
  const blast = content.items?.[ammo]?.explosion;
  return [
    blast
      ? text.t("look.item.blast", { value: blast.damage })
      : text.t("look.item.damage", { value: text.t("ui.inventory.dice", { count, sides }) }),
    text.t("look.item.range", { value: range }),
    text.t("look.item.magazine", { value: capacity }),
  ].join(" · ");
}

function pileCard(
  context: LookContext,
  items: readonly Readonly<ItemInstance>[],
  point: Point,
): LookCard {
  const { text } = context;
  const shown = items.length > 5 ? 4 : 5;
  const rest = items.length - shown;
  return {
    strip: {
      left: text.t("look.strip.pile"),
      right: text.t("look.strip.pileCount", { count: items.length }),
      tone: "item",
    },
    ...pictured(context, "pile"),
    lines: [
      ...items.slice(0, shown).map((item, index): LookLine => {
        const name = [...countedName(context, item)];
        return {
          text: name.length > 20 ? `${name.slice(0, 19).join("")}…` : name.join(""),
          tone: index ? "text" : "hero",
        };
      }),
      ...(rest > 0
        ? [{ text: text.t("look.item.more", { count: rest }), tone: "dim" } as const]
        : []),
    ],
    ...action(context, distanceTo(context, point) <= 1, "sort"),
  };
}

const FUSE_DIGITS: Readonly<Record<number, readonly string[]>> = {
  1: ["..#..", "..#..", "..#..", "..#..", "..#.."],
  2: ["#####", "....#", "#####", "#....", "#####"],
  3: ["#####", "....#", "#####", "....#", "#####"],
  4: ["#...#", "#...#", "#####", "....#", "....#"],
  5: ["#####", "#....", "#####", "....#", "#####"],
};

function fuseCard(context: LookContext, at: number): LookCard {
  const { game, text } = context;
  const seconds = Math.ceil((at - game.state.core.time) / TICKS_PER_SECOND);
  const digit = FUSE_DIGITS[seconds];
  const rows = digit?.flatMap((row) => {
    const wide = `.${[...row].map((dot) => dot + dot).join("")}.`;
    return [wide, wide];
  });
  return {
    strip: { left: text.t("look.strip.fuse"), tone: "danger", loud: true },
    ...(rows ? { picture: { rows, tones: { "#": "danger" } } } : pictured(context, "barrel")),
    lines: [
      title(context, "look.fuse.name"),
      { text: text.t("look.fuse.seconds", { seconds }), tone: "danger" },
      { text: text.t("look.fuse.leave"), tone: "text" },
    ],
  };
}

/* Places */

const EXIT_PICTURES: Readonly<Record<ExitKind, string>> = {
  exit: "wayOut",
  up: "stairsUp",
  down: "stairs",
  lift: "lift",
  overworld: "wayOut",
  site: "wayOut",
};

function exitCard(context: LookContext, point: Point): LookCard {
  const { game, text } = context;
  const { location, core } = game.state;
  const exit = exitAt(location, point)!;
  const on = hasPower(context, exit.powered);
  const named = exit.kind !== "overworld" && exit.kind !== "site";
  return {
    strip: {
      left: text.t(`ui.exit.${named ? exit.kind : "exit"}`).toUpperCase(),
      tone: on ? "wall" : "powerOff",
    },
    ...pictured(context, EXIT_PICTURES[exit.kind]),
    lines: [
      // Where the lift goes is not told: that would give away how deep the place is.
      title(
        context,
        exit.kind === "lift"
          ? "ui.exit.lift"
          : (core.world?.locations[exit.destination]?.nameKey ?? `${exit.destination}.name`),
      ),
      ...(exit.kind === "lift"
        ? story(context, ["look.lift.1", "look.lift.2"], cellKey(point))
        : []),
      ...(on || !exit.powered ? [] : [powerLine(context, exit.powered)]),
    ],
    ...action(context, on && distanceTo(context, point) === 0, "travel", "Enter"),
  };
}

function doorCard(context: LookContext, point: Point): LookCard {
  const { game, content, text } = context;
  const { location } = game.state;
  const door = doorAt(location, point)!;
  const near = distanceTo(context, point) === 1;
  const name = title(context, tileAt(content, location, point)?.nameKey ?? "tile.closedDoor.name");
  const room = facilityRoomAt(location, cellIndex(point, location.width), true);
  const role = room && content.roomRoles?.[room.role];
  const lines = [name];
  if (room?.role === "empty") {
    lines.push({ text: text.t("look.door.noSign"), tone: "dim" });
  } else if (role) {
    lines.push({ text: text.t("look.door.room", { name: role.nameKey }), tone: "dim" });
  }
  if (door.open) {
    return {
      ...pictured(context, "doorOpen"),
      lines,
      ...action(context, near, "close"),
    };
  }
  if (door.powered && !hasPower(context, door.powered)) {
    return {
      strip: { left: text.t("look.strip.noPower"), tone: "powerOff" },
      ...pictured(context, "doorOff"),
      lines: [...lines, powerLine(context, door.powered)],
      ...action(context, false, "open", "O", ...forcing(context, door, near)),
    };
  }
  if (door.badgeLock) {
    return {
      strip: { left: text.t("ui.reader.title"), tone: "badgeLock" },
      ...pictured(context, "doorBadge"),
      lines: [
        ...lines,
        ...(door.badgeLock.inspected
          ? accessLines(context, door.badgeLock.room)
          : [{ text: text.t("look.door.unread"), tone: "dim" } as const]),
      ],
      ...action(context, near, "badge"),
    };
  }
  if (door.locked && door.codeLock) {
    return {
      strip: { left: text.t("look.strip.codeLock"), tone: "warn" },
      ...pictured(context, "doorCode"),
      lines: [...lines, { text: text.t("look.door.code"), tone: "dim" }],
      ...action(context, near, "code", "E", ...forcing(context, door, near)),
    };
  }
  const lock = door.locked && door.interaction && content.objects?.[door.interaction];
  if (lock) {
    return {
      strip: { left: text.t("look.strip.locked"), tone: "warn" },
      ...pictured(context, "doorKey"),
      lines: [title(context, lock.nameKey), ...lines.slice(1)],
      ...action(context, near, "open", "E", ...forcing(context, door, near)),
    };
  }
  return {
    ...pictured(context, "door"),
    lines,
    ...action(context, near, "open", "O"),
  };
}

/** What the display of the lock has told: it is remembered after the first look. */
function accessLines(context: LookContext, room: number): LookLine[] {
  const { game, content, text } = context;
  const holders = badgeHolders(game.state, content, room);
  const fits = (ref: { readonly id: string; readonly facility: string } | undefined) =>
    ref?.facility === game.state.location.facility?.id && holders.some(({ id }) => id === ref?.id);
  const owned = (heroOf(context)?.inventory?.items ?? []).some(
    (item) =>
      (localBadge(game.state, content, item) && fits(item.staff)) || item.badgeCopies?.some(fits),
  );
  return [
    { text: text.t("look.door.holders", { count: holders.length }), tone: "dim" },
    { text: text.t(`look.door.${owned ? "pass" : "noPass"}`), tone: owned ? "ok" : "warn" },
  ];
}

function tileCard(context: LookContext, point: Point): LookCard | undefined {
  const { game, content } = context;
  const { location } = game.state;
  const tile = tileAt(content, location, point);
  const look = tile && content.looks?.tiles[tile.id];
  if (!tile?.nameKey || !look) {
    return;
  }
  const index = cellIndex(point, location.width);
  const supply = location.facility?.lamps[index];
  const surface = smokeField(content, location, game.state.core.time)?.[index]
    ? "ui.world.surface.smoke"
    : location.soot?.[index]
      ? "ui.world.surface.soot"
      : undefined;
  const on = hasPower(context, supply);
  const place = `${location.id}/${cellKey(point)}`;
  const shown = on
    ? { ...look, ...variantOf(look, place) }
    : { ...look, frames: [], ...look.unpowered };
  const rust = look.rusts ? rustAt(context, place) : 0;
  const { picture } = portrait(context, shown);
  const strip = marked(context, look).strip;
  return {
    ...(strip && {
      strip: tile.running
        ? {
            ...strip,
            right: context.text.t(`look.strip.${on ? "on" : "off"}`),
            tone: on ? strip.tone : "powerOff",
          }
        : strip,
    }),
    ...(picture && { picture: { ...picture, ...rustedPicture(picture, place, rust) } }),
    lines: [
      title(context, tile.nameKey),
      ...(surface ? [{ text: context.text.t(surface), tone: "dim" } as const] : []),
      ...story(
        context,
        rust > 0.65 ? ["look.rusty.1", "look.rusty.2"] : shown.lines,
        cellKey(point),
      ),
    ],
    ...action(context, !!tile.bed && distanceTo(context, point) === 0, "sleep"),
  };
}

/** Which of its looks a thing has here, if there are several. */
function variantOf({ variants }: Look, place: string) {
  if (!variants?.length) {
    return;
  }
  let roll =
    hashString(`${place}/variant`) % variants.reduce((total, { weight }) => total + weight, 0);
  const { picture, lines } = variants.find(({ weight }) => (roll -= weight) < 0)!;
  return { picture, lines };
}

/** The iron of a place left long ago has had more time to rust, every piece in its own way. */
function rustAt({ game, content }: LookContext, place: string): number {
  const { core, location } = game.state;
  const site = content.facilities?.find(({ levels }) =>
    levels.some(({ id }) => id === location.id),
  );
  const years = site && yearsAbandoned(content, core.world?.facilities?.[site.id]?.traces);
  const own = (hashString(`${place}/rust`) % 100) / 100;
  return years === undefined
    ? own * 0.3
    : years < 5
      ? 0.1 + years * 0.07 + own * 0.25
      : 0.45 + Math.min(0.3, years * 0.012) + own * 0.25;
}

function marked({ text }: LookContext, { strip }: Look): Pick<LookCard, "strip"> {
  return strip && isColorId(strip.tone)
    ? { strip: { left: text.t(strip.key), tone: strip.tone } }
    : {};
}

function fixtureCard(context: LookContext, fixture: Body, point: Point): LookCard | undefined {
  const { game, content, text } = context;
  const near = distanceTo(context, point) <= 1;
  const on = hasPower(context, fixture.powered);
  if (fixture.controls) {
    const { circuit } = fixture.controls;
    const active = hasPower(context, fixture.controls);
    return {
      strip: {
        left: text.t(`look.strip.${isRoomLightCircuit(circuit) ? "lightSwitch" : "switch"}`),
        right: text.t(`look.strip.${active ? "on" : "off"}`),
        tone: active ? "tech" : "powerOff",
      },
      ...pictured(context, active ? "switchOn" : "switchOff"),
      lines: [
        { text: powerDescription(text, circuit), tone: "hero" },
        ...(on || !fixture.powered ? [] : [powerLine(context, fixture.powered)]),
      ],
      ...action(context, near && on, active ? "off" : "on"),
    };
  }
  const terminal = terminalAt(content, fixture);
  if (terminal) {
    return {
      strip: {
        left: text.t("look.strip.terminal"),
        right: text.t(`look.strip.${on ? "on" : "off"}`),
        tone: on ? "tech" : "powerOff",
      },
      ...pictured(context, on ? "terminal" : "terminalOff"),
      lines: [
        title(context, terminal.nameKey),
        ...(on || !fixture.powered ? [] : [powerLine(context, fixture.powered)]),
        ...(on ? story(context, ["look.terminal.1", "look.terminal.2"], cellKey(point)) : []),
      ],
      ...action(context, near && on, "use"),
    };
  }
  const materials = content.traces?.materials;
  const { object } = fixture;
  if (!object) {
    return;
  }
  if (object === materials?.remains || object === materials?.corpse) {
    const nameKey = content.objects?.[object]?.nameKey;
    return remainsCard(context, point, {
      ...(nameKey ? { nameKey } : {}),
      ...(fixture.templateId ? { templateId: fixture.templateId } : {}),
      ...(fixture.staff ? { staff: fixture.staff } : {}),
      ...(object === materials.remains ? { missingBadge: true } : {}),
    });
  }
  const template = content.objects?.[object];
  const look = content.looks?.objects[object];
  if (!template || !look) {
    return;
  }
  const owner = lockerOwner(content, game.state, text, fixture);
  if (owner) {
    return {
      strip: { left: text.t("look.strip.locker"), tone: "metal" },
      ...portrait(context, look),
      lines: [
        { text: text.t("look.locker.owner", { name: owner.name }), tone: "hero" },
        { text: owner.job, tone: "dim" },
      ],
      ...action(context, near, "open"),
    };
  }
  const need = template.pushStrength;
  const bed = bedAt(content, game.state.location, point);
  if (object === materials?.barricade) {
    return {
      ...portrait(context, look),
      lines: [title(context, template.nameKey), ...story(context, look.lines, cellKey(point))],
      ...action(context, near, "break"),
    };
  }
  const { location } = game.state;
  const supply = location.facility?.lamps[cellIndex(point, location.width)];
  const works = on && hasPower(context, supply);
  return {
    ...marked(context, look),
    ...portrait(context, works ? look : { ...look, frames: [], ...look.unpowered }),
    lines: [
      title(context, template.nameKey),
      ...(fixture.powered && !on ? [powerLine(context, fixture.powered)] : []),
      ...story(context, look.lines, cellKey(point)),
    ],
    ...(bed
      ? action(context, distanceTo(context, point) === 0, "sleep")
      : fixture.container
        ? action(context, near, "open")
        : fixture.readable || fixture.schematic
          ? action(context, near && on, "read")
          : need
            ? {
                actions: [demanding(context, text.t("look.key.step"), "push", "strength", need)],
              }
            : action(context, near && template.do.length > 0, "handle")),
  };
}
