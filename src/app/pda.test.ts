import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { SAVE_VERSION } from "../sim/save/types";
import numbered from "../sim/save/examples/v40.json?raw";
import worn from "../sim/save/examples/v41.json?raw";
import fixture from "../sim/save/examples/v38.json?raw";
import { BrowserInput } from "../platform/browser/browser-input";
import { resolveKey } from "../ui/input/bindings";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createReadableScreen } from "../ui/screens/readable-screen";
import { ScreenStack } from "../ui/screens/screen-stack";

const text = createTranslator("ru", ruMessages, ruLexicon);
// Both fixtures hold a raider's device. A staff template turns it into a service one.
const issued = (save: string) =>
  save.replace('"template": "raiderPda"', '"template": "incidentLog"');
const service = issued(numbered);

function open(rows = 25, save = fixture) {
  const decoded = decodeSave(save, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const game = loadGame(decoded.value.snapshot, depotContent);
  const term = new MemoryTerminal(80, rows);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push({
    onAction() {},
    render(screen) {
      screen.put(0, 0, "@", "hero");
    },
  });
  function read() {
    expect(game.execute({ type: "read", actor: 1, target: 2 }).ok).toBe(true);
    stack.push(createReadableScreen(game, depotContent, text, (command) => game.execute(command)));
  }
  read();
  return { game, term, stack, read };
}

it("counts the owner in a group, shows a quote before the outgoing text and separates long gaps and dates", () => {
  const { term, game, stack } = open();
  expect(stack.showsCrt).toEqual({ pda: { x: 0, y: 0, width: 80, height: 25 } });
  const rows = term.toText().split("\n");
  expect(rows[0]).toContain("КПК · Болт");
  expect(rows[0]).toContain("нет сети · заряд 4%");
  expect(rows[1]).toContain("ГРУППОВОЙ ЧАТ · 4 собеседника");
  expect(rows[4]!.slice(1, 78).trim()).toBe("ДАННЫЕ ПОВРЕЖДЕНЫ");
  expect(rows[5]!.slice(1, 78).trim()).toBe("");
  expect(rows[6]).toContain("14 сентября 2133");
  expect(term.cellAt(rows[0]!.indexOf("нет сети"), 0)?.fg).toBe("terminalError");
  const outgoing = rows.findIndex((row) => row.includes("21:18"));
  expect(term.cellAt(9, outgoing)?.fg).toBe("hero");
  expect(
    term.cellAt(
      9,
      rows.findIndex((row) => row.includes("21:17")),
    )?.fg,
  ).toBe("tech");
  expect(term.cellAt(rows[outgoing]!.indexOf("›"), outgoing)?.fg).toBe("techMuted");
  expect(term.toText().indexOf("› Тут на полу")).toBeLessThan(
    term.toText().indexOf("Это мои гайки"),
  );
  expect(term.toText()).toMatchSnapshot();
  const saved = decodeSave(encodeSave("pda", game.snapshot()), depotContent);
  expect(saved.ok && saved.value.snapshot).toEqual(game.snapshot());
});

it("scrolls between fixed dividers, respects resize and closes via the key strip", () => {
  const { term, stack, game } = open(12);
  const first = term.toText();
  expect(term.cellAt(78, 3)?.ch).toBe("↑");
  expect(term.cellAt(78, 8)?.ch).toBe("↓");
  expect(first).not.toContain("01:33");
  stack.handle({ type: "move", direction: "south" });
  expect(term.toText()).not.toContain("··:··");
  stack.handle({ type: "pointer", kind: "move", dragFrom: { x: 78, y: 4 }, cell: { x: 78, y: 8 } });
  expect(term.toText()).toContain("01:33");
  expect(term.toText().split("\n").slice(0, 3)).toEqual(first.split("\n").slice(0, 3));
  term.resize(101, 32);
  expect(stack.showsCrt).toEqual({ pda: { x: 10, y: 3, width: 80, height: 25 } });
  expect(term.cellAt(0, 0)).toMatchObject({
    ch: "@",
    fg: "hero",
    layers: [{ color: "restDark", opacity: 0.65 }],
  });
  expect(term.cellAt(10, 3)).toEqual({ ch: "┌", fg: "techDim", bg: "techBg" });
  expect(term.cellAt(89, 27)?.ch).toBe("┘");
  expect(term.cellAt(88, 6)?.ch).toBe("↑");
  expect(term.toText()).toContain("01:33");
  for (let i = 0; i < 3; i += 1) {
    stack.handle({ type: "pointer", kind: "click", cell: { x: 88, y: 6 } });
  }
  expect(term.toText()).toContain("··:··");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 15, y: 23 } });
  expect(game.state.core.interaction?.kind).toBe("readable");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 25, y: 26 } });
  expect(game.state.core.interaction).toBeUndefined();
});

it("keeps the same owner and charge on legacy devices across reads", () => {
  const legacy = fixture
    .replace('"saveVersion": 38', '"saveVersion": 37')
    .replace(/"device":\s*\{[^}]+\},/u, "");
  const { term, stack, read } = open(28, legacy);
  const first = term.toText();
  expect(first).toMatch(/КПК · Болт .*заряд \d+%/u);
  stack.handle({ type: "cancel" });
  read();
  expect(term.toText()).toEqual(first);
});

it("adds the small case only when both dimensions fit and keeps the glass inside it", () => {
  const { term, stack } = open(28, service);
  for (const [cols, rows] of [
    [87, 28],
    [88, 27],
    [98, 39],
    [99, 36],
  ] as const) {
    term.resize(cols, rows);
    expect(term.toText().includes("КПК-4М")).toBe(cols >= 88 && rows >= 28);
    expect(term.toText()).not.toContain("ПИТАНИЕ");
  }
  term.resize(88, 28);
  expect(stack.showsCrt).toEqual({ pda: { x: 4, y: 1, width: 80, height: 25 } });
  expect(term.toText()).toContain("КПК-4М  инв. 123450007");
  expect(term.cellAt(67, 26)).toMatchObject({ ch: "●", fg: "danger" });
  expect(term.cellAt(77, 26)).toMatchObject({ ch: "●", fg: "pdaOff" });
  expect(term.toText()).toMatchSnapshot();
});

it("renders the full housing, a decodable 30-bit label and a green light from 15 percent", () => {
  const { term, stack, game } = open(39, service.replace('"charge": 14', '"charge": 15'));
  term.resize(99, 39);
  expect(stack.showsCrt).toEqual({ pda: { x: 9, y: 5, width: 80, height: 25 } });
  const rows = term.toText().split("\n");
  expect(rows[2]!.indexOf("КПК-4М")).toBe(9);
  expect(rows[3]!.indexOf("инв. 123450007")).toBe(9);
  expect(term.cellAt(87, 0)?.bg).not.toBe("pdaOff");
  expect(term.cellAt(15, 31)?.bg).toBe("pdaShell");
  expect(term.cellAt(15, 32)?.ch).toBe("↑");
  expect(term.cellAt(72, 2)).toMatchObject({ ch: "●", fg: "pdaGreen" });
  expect(term.toText()).toContain("ПИТАНИЕ");
  expect(term.toText()).toMatchSnapshot();
  const bits = Array.from({ length: 15 }, (_, i) =>
    [" ", "▐", "▌", "█"]
      .indexOf(term.cellAt(73 + i, 33)!.ch)
      .toString(2)
      .padStart(2, "0"),
  ).join("");
  expect(parseInt(bits, 2)).toBe(123450007);
  term.resize(120, 41);
  expect(stack.showsCrt).toEqual({ pda: { x: 20, y: 6, width: 80, height: 25 } });
  expect(term.toText()).toContain("инв. 123450007");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 27, y: 35 } });
  expect(term.toText()).not.toContain("··:··");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 69, y: 34 } });
  expect(game.state.core.interaction).toBeUndefined();
});

it("lights each physical arrow until release, including overlapping presses and loss of focus", () => {
  const { term, stack } = open(25, service);
  term.resize(99, 37);
  const target = new EventTarget();
  const browser = new BrowserInput(
    target as HTMLCanvasElement,
    resolveKey,
    () => undefined,
    (direction, pressed) => stack.setArrow(direction, pressed),
  );
  const unsubscribe = browser.subscribe(
    (action) => stack.handle(action),
    () => false,
  );
  const key = (type: string, code: string) =>
    target.dispatchEvent(Object.assign(new Event(type), { code }));
  try {
    for (const [code, x, y] of [
      ["ArrowUp", 15, 31],
      ["ArrowDown", 15, 33],
      ["ArrowLeft", 11, 32],
      ["ArrowRight", 19, 32],
    ] as const) {
      key("keydown", code);
      expect(term.cellAt(x, y)).toMatchObject({ fg: "pdaRecess", bg: "pdaLabel" });
      const held = term.toText();
      key("keyup", code);
      expect(term.cellAt(x, y)?.bg).toBe("pdaEdge");
      expect(term.toText()).toBe(held);
    }
    key("keydown", "ArrowUp");
    key("keydown", "ArrowLeft");
    expect(term.cellAt(15, 31)?.bg).toBe("pdaLabel");
    expect(term.cellAt(11, 32)?.bg).toBe("pdaLabel");
    key("keyup", "ArrowUp");
    expect(term.cellAt(15, 31)?.bg).toBe("pdaEdge");
    expect(term.cellAt(11, 32)?.bg).toBe("pdaLabel");
    target.dispatchEvent(new Event("blur"));
    expect(term.cellAt(11, 32)?.bg).toBe("pdaEdge");
  } finally {
    unsubscribe();
  }
});

it("keeps a migrated device's number and battery through saves and reopens", () => {
  const { term, game, stack } = open(28, issued(fixture));
  term.resize(88, 28);
  const label = term.toText().match(/инв\. [1-9]\d{8}/u)?.[0];
  expect(label).toBeDefined();
  stack.handle({ type: "cancel" });
  const again = open(28, encodeSave("pda", game.snapshot()));
  again.term.resize(88, 28);
  expect(again.term.toText()).toContain(label);
  expect(again.term.toText()).toContain("заряд 4%");
  expect(decodeSave(numbered.replace("123450007", "9999999999"), depotContent).ok).toBe(false);
});

it("matches a legacy open conversation to the numbered device on the ground", () => {
  const { game } = open();
  const previous = encodeSave("old", game.snapshot())
    .replace(`"saveVersion":${SAVE_VERSION}`, '"saveVersion":39')
    .replaceAll(/,"inventoryNumber":\d+/g, "");
  const saved = decodeSave(previous, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const { core, locations } = saved.value.snapshot;
  const document = locations[0]!.entities[2]!.item!.readable!;
  expect(document.device?.inventoryNumber).toBeGreaterThanOrEqual(100_000_000);
  expect(core.interaction).toEqual({ kind: "readable", document });
});

it("rejects invalid saved battery and skeleton states", () => {
  for (const bad of ['"charge": 0', '"charge": 96', '"charge": 1.5']) {
    expect(decodeSave(fixture.replace('"charge": 4', bad), depotContent).ok).toBe(false);
  }
  expect(
    decodeSave(fixture.replace('"skeleton": true', '"skeleton": "yes"'), depotContent).ok,
  ).toBe(false);
});

it("gives a raider's device a warm housing and no inventory label or barcode", () => {
  const { term } = open(39, numbered);
  term.resize(99, 39);
  expect(term.toText()).toContain("КПК-4М");
  expect(term.toText()).not.toContain("инв.");
  expect(term.cellAt(15, 31)?.bg).toBe("pdaRaiderShell");
  expect(term.cellAt(15, 32)).toMatchObject({ ch: "↑", fg: "pdaRaiderKey", bg: "pdaRaiderEdge" });
  expect(term.cellAt(8, 15)?.bg).toBe("pdaRaiderRecess");
  for (let x = 72; x <= 88; x += 1) {
    for (const y of [32, 33, 34]) {
      expect(term.cellAt(x, y)).toEqual({ ch: " ", fg: "text", bg: "pdaRaiderShell" });
    }
  }
  term.resize(88, 28);
  expect(term.toText()).toContain("КПК-4М");
  expect(term.toText()).not.toContain("инв.");
  expect(term.cellAt(4, 26)?.bg).toBe("pdaRaiderShell");
});

function stains(term: MemoryTerminal, origin: { x: number; y: number }) {
  const found: string[] = [];
  for (let y = 0; y < term.rows; y += 1) {
    for (let x = 0; x < term.cols; x += 1) {
      const cell = term.cellAt(x, y);
      if (cell?.overlay) {
        const { ch, fg, opacity } = cell.overlay;
        found.push([x - origin.x, y - origin.y, ch, fg, opacity.toFixed(2)].join(" "));
      }
    }
  }
  return found;
}

it("draws lost keys, blood on the housing and cracks on the glass the same way on every read", () => {
  const { term, stack, read } = open(39, worn);
  term.resize(99, 39);
  const panel = { x: 9, y: 5, width: 80, height: 25 };
  const shown = term.toText();
  expect(shown).not.toContain("ПАМЯТЬ");
  expect(shown).not.toContain("СВЯЗЬ");
  expect(shown).toContain("КАНАЛ");
  expect(shown).toContain("ПИТАНИЕ");
  for (const x of [23, 31, 45, 53]) {
    expect(term.cellAt(x, 33)).toMatchObject({ ch: " ", bg: "pdaRaiderRecess" });
  }

  const blood = stains(term, panel);
  expect(blood.length).toBeGreaterThan(8);
  expect(blood.every((stain) => /^-?\d+ -?\d+ [█▀▄] pdaBlood(Dark)? 0\.\d\d$/u.test(stain))).toBe(
    true,
  );
  for (const stain of blood) {
    const [x, y] = stain.split(" ").map(Number) as [number, number];
    expect(x < 0 || x >= panel.width || y < 0 || y >= panel.height).toBe(true);
    expect(term.cellAt(panel.x + x, panel.y + y)?.bg).toMatch(/^pdaRaider/u);
  }

  const crt = stack.showsCrt;
  if (typeof crt !== "object" || !crt.damage) {
    throw new Error("Expected a cracked display.");
  }
  expect(crt.pda).toEqual(panel);
  expect(crt.damage.cracks.length).toBeGreaterThan(3);
  expect(crt.damage.cracks.every(({ opacity }) => opacity > 0 && opacity <= 1)).toBe(true);
  const [first] = crt.damage.cracks;
  expect(first!.x1).toBeGreaterThanOrEqual(0);
  expect(first!.x1).toBeLessThanOrEqual(80);
  expect(first!.y1).toBeGreaterThanOrEqual(0);
  expect(first!.y1).toBeLessThanOrEqual(25);

  stack.handle({ type: "cancel" });
  read();
  expect(stains(term, panel)).toEqual(blood);
  expect(stack.showsCrt).toEqual(crt);

  // A larger window moves the device but not the marks on it.
  term.resize(120, 41);
  expect(stains(term, { x: 20, y: 6 })).toEqual(blood);
  // The small housing shows whatever part of the same stain reaches it.
  term.resize(88, 28);
  const small = stains(term, { x: 4, y: 1 });
  expect(
    small.every((stain) => blood.some((full) => full.startsWith(stain.split(" pda")[0]!))),
  ).toBe(true);
  // Without a housing nothing is left of the blood, and the glass is still cracked.
  term.resize(80, 25);
  expect(stains(term, { x: 0, y: 0 })).toEqual([]);
  expect(stack.showsCrt).toMatchObject({ damage: crt.damage });
});

it("keeps clean devices clean and rejects malformed wear in a save", () => {
  const { term, stack } = open(39, numbered);
  term.resize(99, 39);
  expect(stains(term, { x: 0, y: 0 })).toEqual([]);
  expect(stack.showsCrt).toEqual({ pda: { x: 9, y: 5, width: 80, height: 25 } });
  expect(term.toText()).toContain("ПАМЯТЬ");
  for (const bad of ['"lostKeys": 16', '"lostKeys": 0', '"lostKeys": 1.5']) {
    expect(decodeSave(worn.replace('"lostKeys": 5', bad), depotContent).ok).toBe(false);
  }
  expect(decodeSave(worn.replace('"blood": true', '"blood": false'), depotContent).ok).toBe(false);
  expect(decodeSave(worn.replace('"crack": true', '"crack": 1'), depotContent).ok).toBe(false);
  expect(decodeSave(worn.replace(/"wear":\s*\{[^}]+\}/u, '"wear": {}'), depotContent).ok).toBe(
    false,
  );
  const older = decodeSave(numbered, depotContent);
  expect(
    older.ok && older.value.snapshot.locations[0]!.entities[2]!.item!.readable!.device,
  ).toEqual({ inventoryNumber: 123450007, charge: 14, owner: "incident.raiders.name.17" });
});

function pointer(stack: ScreenStack) {
  const target = Object.assign(new EventTarget(), { setPointerCapture() {} });
  const browser = new BrowserInput(
    target as unknown as HTMLCanvasElement,
    resolveKey,
    (x, y) => ({ x, y }),
    undefined,
    (cell) => stack.setPress(cell),
  );
  const unsubscribe = browser.subscribe(
    (action) => stack.handle(action),
    () => false,
  );
  const send = (type: string, clientX: number, clientY: number) =>
    target.dispatchEvent(
      Object.assign(new Event(type), {
        clientX,
        clientY,
        pointerId: 1,
        button: 0,
        isPrimary: true,
      }),
    );
  return { send, unsubscribe };
}

it("lights the power key while the pointer holds it and switches off on release", () => {
  const lit = { fg: "pdaRecess", bg: "pdaLabel" };
  const idle = { fg: "terminalError", bg: "pdaEdge" };
  {
    const { term, stack, game } = open(39, service);
    term.resize(99, 39);
    const { send, unsubscribe } = pointer(stack);
    expect(term.cellAt(58, 33)).toMatchObject(idle);
    send("pointerdown", 58, 33);
    expect(term.cellAt(58, 33)).toMatchObject(lit);
    expect(term.cellAt(56, 33)).toMatchObject(lit);
    expect(game.state.core.interaction?.kind).toBe("readable");
    send("pointerup", 58, 33);
    expect(term.cellAt(58, 33)).toMatchObject(idle);
    expect(game.state.core.interaction?.kind).toBe("readable");
    send("click", 58, 33);
    expect(game.state.core.interaction).toBeUndefined();
    unsubscribe();
  }
  {
    // A hand that slides along the key still presses it.
    const { term, stack, game } = open(39, service);
    term.resize(99, 39);
    const { send, unsubscribe } = pointer(stack);
    send("pointerdown", 58, 33);
    send("pointermove", 61, 33);
    expect(term.cellAt(58, 33)).toMatchObject(lit);
    send("pointerup", 61, 33);
    expect(game.state.core.interaction).toBeUndefined();
    unsubscribe();
  }
  {
    // Sliding off the key before letting go cancels the press.
    const { term, stack, game } = open(39, service);
    term.resize(99, 39);
    const { send, unsubscribe } = pointer(stack);
    send("pointerdown", 58, 33);
    send("pointermove", 58, 30);
    expect(term.cellAt(58, 33)).toMatchObject(idle);
    send("pointermove", 60, 33);
    expect(term.cellAt(58, 33)).toMatchObject(lit);
    send("pointermove", 40, 20);
    send("pointerup", 40, 20);
    send("click", 40, 20);
    expect(term.cellAt(58, 33)).toMatchObject(idle);
    expect(game.state.core.interaction?.kind).toBe("readable");
    // Another key does not light up under the pointer.
    send("pointerdown", 47, 33);
    expect(term.cellAt(47, 33)).toMatchObject({ fg: "text", bg: "pdaEdge" });
    send("pointerup", 47, 33);
    unsubscribe();
  }
});

it("lets a lost power key still switch the device off", () => {
  const { term, stack, game } = open(39, worn.replace('"lostKeys": 5', '"lostKeys": 8'));
  term.resize(99, 39);
  expect(term.toText()).not.toContain("ПИТАНИЕ");
  expect(term.toText()).toContain("ПАМЯТЬ");
  stack.handle({ type: "pointer", kind: "click", cell: { x: 58, y: 33 } });
  expect(game.state.core.interaction).toBeUndefined();
});

it("may soil or crack a carried device when its carrier is wounded, and never loses its keys", () => {
  const decoded = decodeSave(numbered, depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const outcomes = new Set<string>();
  for (let seed = 1; seed <= 60; seed += 1) {
    const snapshot = structuredClone(decoded.value.snapshot);
    snapshot.core.rng = [seed, seed * 7, seed * 13, seed * 29];
    snapshot.locations[0]!.entities[1]!.health = { hp: 20 };
    const game = loadGame(snapshot, depotContent, { allowDevCommands: true });
    const before = structuredClone(game.state.core.rng);
    expect(
      game.execute({ type: "dev.wound", actor: 1, zone: "leg", severity: "light", target: 1 }).ok,
    ).toBe(true);
    // Nobody carries the device yet, so the wound rolls nothing for it.
    expect(game.state.core.rng).toEqual(before);
    expect(game.state.location.entities[2]!.item!.readable!.device!.wear).toBeUndefined();
    expect(game.execute({ type: "pickUp", actor: 1, item: 2 }).ok).toBe(true);
    expect(
      game.execute({ type: "dev.wound", actor: 1, zone: "arm", severity: "light", target: 1 }).ok,
    ).toBe(true);
    const carried = game.state.location.entities[1]!.inventory!.items.find(
      ({ readable }) => readable,
    );
    const wear = carried!.readable!.device!.wear;
    expect(wear?.lostKeys).toBeUndefined();
    outcomes.add(JSON.stringify(wear ?? {}));
    const saved = decodeSave(encodeSave("worn", game.snapshot()), depotContent);
    expect(saved.ok && saved.value.snapshot).toEqual(game.snapshot());
  }
  expect(outcomes).toContain("{}");
  expect(outcomes).toContain('{"blood":true}');
  expect([...outcomes].some((wear) => wear.includes("crack"))).toBe(true);
});
