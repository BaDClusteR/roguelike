import type { ContentRegistry } from "../sim/templates";

/*
 * The security wing under the old warehouse: Gleb, the guard on duty, is locked in the security
 * room at the far end and talks the Courier through the wing over a walkie-talkie lying at the
 * entrance. Light first, then the door with the keypad, then the pass of a dead colleague, then the
 * lever by his door.
 */

export const guideTags = {
  gleb: "guide.gleb",
  passDoor: "guide.passDoor",
  security: "guide.security",
} as const;

export const guideFlags = {
  met: "guide.met",
  light: "guide.light",
  code: "guide.code",
  pass: "guide.pass",
  freed: "guide.freed",
  /** Face to face: the walkie has nothing more to say. */
  seen: "guide.seen",
  joined: "guide.joined",
  home: "guide.home",
} as const;

export const guideCodeKey = "securityWing.door";
export const guideDialog = "dialog.walkie.guide";

const flag = (key: string) => ({ type: "flag", key, equals: true }) as const;
const not = (key: string) => ({ type: "not", of: flag(key) }) as const;
const jump = (node: string) => ({ type: "jumpDialog", dialog: guideDialog, node }) as const;

export const guideObjects = {
  "object.wingBreaker": {
    nameKey: "object.wingBreaker.name",
    glyph: { ch: "/", fg: "warn" },
    lever: true,
    deniedKey: "script.guide.breakerDown",
    if: not(guideFlags.light),
    do: [
      { type: "toggleLighting" },
      { type: "setFlag", key: guideFlags.light, value: true },
      { type: "message", textKey: "script.guide.light" },
      jump("lit"),
    ],
  },
  "object.wingPassDoor": {
    nameKey: "object.wingPassDoor.name",
    deniedKey: "script.guide.passRequired",
    if: { type: "hasItem", item: "item.securityPass" },
    do: [
      { type: "setDoor", tag: guideTags.passDoor, open: true, locked: false },
      { type: "message", textKey: "script.guide.passOpened" },
      jump("passed"),
    ],
  },
  "object.wingLever": {
    nameKey: "object.wingLever.name",
    glyph: { ch: "/", fg: "psi" },
    lever: true,
    deniedKey: "script.guide.leverUsed",
    if: not(guideFlags.freed),
    do: [
      { type: "setDoor", tag: guideTags.security, open: true, locked: false },
      { type: "setFlag", key: guideFlags.freed, value: true },
      { type: "message", textKey: "script.guide.securityOpened" },
      jump("freed"),
    ],
  },
} as const satisfies ContentRegistry["objects"];

export const guideItems = {
  "item.securityPass": {
    id: "item.securityPass",
    kind: "misc",
    stackable: false,
    weight: 5,
    nameKey: "item.securityPass.name",
    descriptionKey: "item.securityPass.description",
    glyph: { ch: ":", fg: "tech" },
  },
} as const satisfies ContentRegistry["items"];

export const guideCodes = {
  [guideCodeKey]: { length: 4 },
} as const satisfies ContentRegistry["doorCodes"];

/** What the walkie says when the Courier gets somewhere first: the voice follows on the map. */
export const guideTriggers = [
  {
    id: "guide.breakerRoom",
    on: { type: "enterZone", zone: "breakerRoom", playerOnly: true },
    if: not(guideFlags.light),
    once: true,
    do: [jump("atBreaker")],
  },
  {
    id: "guide.codeDoor",
    on: { type: "enterZone", zone: "codeDoor", playerOnly: true },
    if: not(guideFlags.code),
    once: true,
    do: [jump("atCode")],
  },
  {
    id: "guide.pastCode",
    on: { type: "enterZone", zone: "pastCode", playerOnly: true },
    once: true,
    do: [{ type: "setFlag", key: guideFlags.code, value: true }, jump("pastCode")],
  },
  {
    id: "guide.archive",
    on: { type: "enterZone", zone: "archive", playerOnly: true },
    once: true,
    do: [jump("body")],
  },
  {
    id: "guide.pass",
    on: { type: "itemPickedUp", item: "item.securityPass" },
    once: true,
    do: [{ type: "setFlag", key: guideFlags.pass, value: true }, jump("pass")],
  },
  {
    id: "guide.camera",
    on: { type: "enterZone", zone: "cameraCorridor", playerOnly: true },
    once: true,
    do: [
      { type: "message", textKey: "script.guide.camera", important: true },
      { type: "spawn", creature: "creature.rat", at: "storeroom" },
      { type: "spawn", creature: "creature.rat", at: "storeroom" },
      jump("camera"),
    ],
  },
  {
    id: "guide.seen",
    on: { type: "enterZone", zone: "glebSight", playerOnly: true },
    if: flag(guideFlags.freed),
    once: true,
    do: [
      { type: "setFlag", key: guideFlags.seen, value: true },
      { type: "hangUp" },
      { type: "message", textKey: "script.guide.seen" },
    ],
  },
  {
    id: "guide.securityDoor",
    on: { type: "enterZone", zone: "securityDoor", playerOnly: true },
    if: not(guideFlags.freed),
    once: true,
    do: [jump("lever")],
  },
] as const satisfies NonNullable<import("../sim/world/build-location").LocationMap["triggers"]>;

/** At the Pass Gleb leaves the Courier and sits down by the fire with Vera and Ilya. */
export const guideHome = {
  id: "guide.home",
  on: { type: "locationEntered", location: "location.settlement" },
  if: { type: "all", of: [flag(guideFlags.joined), not(guideFlags.home)] },
  once: true,
  do: [
    { type: "leaveParty", tag: guideTags.gleb },
    { type: "settle", tag: guideTags.gleb, zone: "glebSeat", sit: true },
    { type: "setFlag", key: guideFlags.home, value: true },
    { type: "message", textKey: "script.guide.home", important: true },
  ],
} as const;
