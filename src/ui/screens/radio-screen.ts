import type { Translator } from "../../i18n";
import type { DeviceCommand } from "../../sim/commands/command";
import type { CommandResult, Game } from "../../sim/game";
import {
  caughtStations,
  FAINT_RECEPTION,
  onAir,
  radioPosition,
  radioReception,
  radioTuning,
} from "../../sim/rules/radio";
import type { RadioBand, RadioStation, Reception } from "../../sim/rules/radio";
import type { ItemId } from "../../sim/state/items";
import type { ContentRegistry } from "../../sim/templates";
import type { RunClock } from "../clock";
import { drawBentBook, drawFolio, drawLeaf } from "../book";
import { grain } from "../grain";
import type { InputAction } from "../input/input";
import { penLine, writeByHand } from "../notebook-paper";
import { stationFrequency, stationWords } from "../radio-words";
import { clamp01, HalfCells, smoothNoise } from "../half-cells";
import { drawRust, drawSheetEdges } from "../hardware";
import type { CellPosition, ColorId, Terminal } from "../terminal";
import { contains, fill } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { engrave, print, printRight, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

/*
 * A receiver with three scales under each other and one pointer for all of them. The knob pulls the
 * pointer, and words of a station come through the noise as it gets nearer.
 */

const WIDTH = 78;
const HEIGHT = 20;
const AIR_ROWS = 5;
/** The leaf with the stations lies to the right of the receiver when there is room. */
const LEAF_WIDTH = 28;
/** Rows of one station on the leaf: the place on the scale, the name, and a gap. */
const LEAF_ENTRY = 3;
/** Steps a second the pointer runs to a station chosen on the leaf. */
const GLIDE_SPEED = 60;
const SCALE_LEFT = 9;
const SCALE_WIDTH = 59;
const RUST = 0.8;
const TAU = Math.PI * 2;
const UPPER = 3;
const LOWER = 12;
const LEFT_HALF = 9;
const RIGHT_HALF = 6;
/** A tap moves the pointer by one step; a key held longer than this spins the knob. */
const HOLD_MS = 300;
/** A station is written down after that much listening, not when the pointer flies past it. */
const LISTEN_MS = 1200;
/** Below this only noise is heard. */
const AUDIBLE = FAINT_RECEPTION;

const clockTime = (minute: number) =>
  `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;

type Hold = "power" | "scale" | "knob" | "west" | "east";

export function createRadioScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  options: {
    readonly item: ItemId;
    readonly submit: (command: DeviceCommand) => CommandResult;
    readonly run?: RunClock;
  },
): Screen {
  const rules = content.radio ?? { bands: [], stations: [] };
  const { bands } = rules;
  const tuned = radioTuning(game.state.core, rules);
  let band = Math.max(
    0,
    bands.findIndex(({ id }) => id === tuned.band),
  );
  let step = tuned.step;
  const { depth } = radioPosition(game.state.core, game.state.location);

  let now = 0;
  let moving = false;
  let stop: (() => void) | undefined;
  const arrows = new Set<"west" | "east">();
  let hold: Hold | undefined;
  let pushedFor = 0;
  let carry = 0;
  let listened = 0;
  let grip = { x: 0, step: 0 };
  let areas: Record<Hold, Rect> | undefined;
  let bandKeys: Rect[] = [];
  let air: { key: string; reception: Reception | undefined } | undefined;
  // The leaf with the stations: whether it is in front (on a small screen), has the keys, its line.
  let leafOpen = false;
  let leafKeys = false;
  let line = 0;
  let glide: number | undefined;
  let leafArea: Rect | undefined;
  let corner: Rect | undefined;
  let leafRows: { readonly rect: Rect; readonly index: number }[] = [];
  /** The station under the mouse. */
  let pointedRow: number | undefined;
  let wide = true;

  const scale = (): RadioBand | undefined => bands[band];
  const heard = (station: RadioStation) =>
    game.state.core.radio?.heard.includes(station.id) === true;

  function reception(): Reception | undefined {
    const key = `${band}/${step}`;
    const current = scale();
    if (air?.key !== key) {
      air = {
        key,
        reception: current && radioReception(game.state, content, current.id, step),
      };
    }
    return air.reception;
  }

  /** A station the Courier knows, but which is not on the air at this hour. */
  function silent(): RadioStation | undefined {
    const current = scale()?.id;
    return rules.stations.find(
      (station) =>
        station.band === current &&
        Math.abs(step - station.at) < station.width / 2 &&
        heard(station) &&
        !onAir(content, station, game.state.core.time),
    );
  }

  const written = () => caughtStations(content, game.state.core);

  /** The pointer runs along the cord to a station from the leaf. */
  function goTo(index: number) {
    const station = written()[index];
    const target = station && bands.findIndex(({ id }) => id === station.band);
    if (!station || target === undefined || target < 0) {
      return;
    }
    line = index;
    switchBand(target);
    if (moving) {
      glide = station.at;
    } else {
      turnTo(station.at);
      listen();
    }
  }

  function moveLine(delta: number) {
    const count = written().length;
    if (count) {
      line = (line + delta + count) % count;
    }
  }

  function perLeaf(): number {
    return Math.max(1, Math.floor(((leafArea?.height ?? HEIGHT) - 3) / LEAF_ENTRY));
  }

  function turnTo(next: number) {
    const place = Math.max(0, Math.min(scale()?.steps ?? 0, next));
    if (place !== step) {
      step = place;
      listened = 0;
    }
  }

  function turn(steps: number) {
    turnTo(step + steps);
    // Without a running clock nobody waits by a station: it counts at once.
    if (!moving) {
      listen();
    }
  }

  /** The cord does not move when the band is switched, so the pointer keeps its place. */
  function switchBand(next: number) {
    const from = scale();
    const to = bands[next];
    if (from && to && next !== band) {
      step = Math.round((step / from.steps) * to.steps);
      band = next;
      listened = 0;
    }
  }

  function listen() {
    const current = scale();
    if (current) {
      options.submit({
        type: "tuneRadio",
        actor: game.state.core.playerId,
        item: options.item,
        band: current.id,
        step,
      });
    }
  }

  function turnOff() {
    listen();
    stack.pop();
  }

  const direction = () =>
    Number(arrows.has("east") || hold === "east") - Number(arrows.has("west") || hold === "west");

  function tick(ms: number) {
    const passed = Math.min(200, Math.max(0, ms - now));
    now = ms;
    const way = direction();
    if (way) {
      glide = undefined;
    } else if (glide !== undefined) {
      const left = glide - step;
      const steps = Math.max(1, Math.round((passed / 1000) * GLIDE_SPEED));
      turnTo(step + Math.sign(left) * Math.min(Math.abs(left), steps));
      if (step === glide) {
        glide = undefined;
      }
      return;
    }
    if (way) {
      pushedFor += passed;
      carry += pushedFor < HOLD_MS ? 0 : (passed / 1000) * Math.min(48, 12 + pushedFor / 40);
      const steps = Math.floor(carry);
      carry -= steps;
      if (steps) {
        turnTo(step + way * steps);
      }
      return;
    }
    pushedFor = 0;
    carry = 0;
    const before = listened;
    listened += passed;
    if (before < LISTEN_MS && listened >= LISTEN_MS) {
      listen();
    }
  }

  function seek(cell: CellPosition) {
    const steps = scale()?.steps;
    if (areas && steps) {
      turnTo(Math.round(((cell.x - areas.scale.x - 1) / (SCALE_WIDTH - 1)) * steps));
    }
  }

  return {
    transparent: true,
    acceptsTab: true,
    onEnter() {
      stop = options.run?.((ms) => {
        moving = ms !== undefined;
        if (ms !== undefined) {
          tick(ms);
        }
      });
    },
    onExit() {
      stop?.();
    },
    onCover() {
      arrows.clear();
      hold = undefined;
    },
    onArrow(way, pressed) {
      if (way !== "west" && way !== "east") {
        return;
      }
      if (pressed) {
        arrows.add(way);
        pushedFor = 0;
      } else {
        arrows.delete(way);
      }
    },
    onPress(cell) {
      hold = undefined;
      if (!cell || !areas) {
        return;
      }
      for (const kind of ["power", "scale", "west", "east", "knob"] as const) {
        if (contains(areas[kind], cell)) {
          hold = kind;
          break;
        }
      }
      pushedFor = 0;
      if (hold === "scale") {
        seek(cell);
      } else if (hold === "knob") {
        grip = { x: cell.x, step };
      } else if (hold === "west" || hold === "east") {
        turn(hold === "west" ? -1 : 1);
      }
    },
    onAction(action) {
      if (action.type === "switchPanel") {
        // On a big screen Tab gives the keys to the leaf; on a small one it lays the leaf on top.
        leafKeys = !leafKeys;
        leafOpen = leafKeys;
        return;
      }
      if (leafKeys) {
        if (action.type === "cancel") {
          leafKeys = leafOpen = false;
        } else if (action.type === "confirm") {
          goTo(line);
          leafOpen = false;
          leafKeys = wide;
        } else if (action.type === "move" && !action.repeat) {
          const page = perLeaf();
          if (action.direction === "north" || action.direction === "south") {
            moveLine(action.direction === "north" ? -1 : 1);
          } else if (action.direction === "west" || action.direction === "east") {
            const count = written().length;
            const step = action.direction === "west" ? -page : page;
            line = Math.max(0, Math.min(count - 1, Math.floor((line + step) / page) * page));
          }
        } else if (action.type === "pointer" || action.type === "scrollText") {
          leafPointer(action);
        }
        return;
      }
      if (action.type === "cancel" || action.type === "confirm") {
        turnOff();
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          switchBand(band + (action.direction === "north" ? -1 : 1));
        } else if (
          (action.direction === "west" || action.direction === "east") &&
          // While the clock runs, it turns the knob for a key that is held.
          !(action.repeat && moving)
        ) {
          turn(action.direction === "west" ? -1 : 1);
        }
      } else if (action.type === "scrollText") {
        turn(action.delta * 10);
      } else if (action.type === "pointer") {
        if (action.kind === "wheel") {
          turn(action.delta);
        } else if (action.kind === "move" && action.dragFrom) {
          if (hold === "scale") {
            seek(action.cell);
          } else if (hold === "knob") {
            turnTo(grip.step + action.cell.x - grip.x);
          }
        } else if (action.kind === "move" || action.kind === "leave") {
          leafPointer(action);
        } else if (action.kind === "click") {
          const { cell } = action;
          const next = bandKeys.findIndex((rect) => contains(rect, cell));
          if (leafPointer(action)) {
            return;
          } else if (areas && contains(areas.power, cell)) {
            turnOff();
          } else if (next >= 0) {
            switchBand(next);
          }
        }
      }
    },
    render(term) {
      term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
        { color: "restDark", opacity: 0.8 },
      ]);
      wide = term.cols >= WIDTH + LEAF_WIDTH + 6;
      const x = Math.floor((term.cols - WIDTH - (wide ? LEAF_WIDTH + 4 : 0)) / 2);
      const spare = term.rows - HEIGHT - AIR_ROWS;
      const y = Math.floor(spare / 2) + (spare >= 6 ? 1 : 0);
      const caught = reception();
      const clarity = caught?.clarity ?? 0;
      drawCase(term, x, y);
      drawDial(term, x, y);
      drawCloth(term, x, y, clarity);
      const round = new HalfCells(WIDTH, HEIGHT);
      drawEye(round, clarity);
      drawKnob(round);
      round.draw(term, x, y);
      drawKeys(term, x, y);
      drawAir(term, { x, y: y + HEIGHT + (spare >= 4 ? 1 : 0), width: WIDTH, height: AIR_ROWS });
      leafArea = corner = undefined;
      leafRows = [];
      if (wide) {
        drawStationLeaf(term, {
          x: x + WIDTH + 3,
          y: y + 1,
          width: LEAF_WIDTH,
          height: HEIGHT - 2,
        });
      } else if (leafOpen) {
        drawStationLeaf(term, {
          x: x + WIDTH - LEAF_WIDTH - 1,
          y: y + 2,
          width: LEAF_WIDTH,
          height: HEIGHT - 3,
        });
      } else {
        drawCorner(term, x + WIDTH - 1, y);
      }
    },
  };

  /** A click or a wheel over the leaf: true when it was meant for it. */
  function leafPointer(action: InputAction): boolean {
    if (action.type === "scrollText") {
      moveLine(action.delta);
      return true;
    }
    if (action.type !== "pointer" || action.kind === "leave") {
      pointedRow = undefined;
      return false;
    }
    const { cell } = action;
    pointedRow = leafRows.find(({ rect }) => contains(rect, cell))?.index;
    if (corner && action.kind === "click" && contains(corner, cell)) {
      leafOpen = leafKeys = true;
      return true;
    }
    if (!leafArea || !contains(leafArea, cell)) {
      if (action.kind === "click" && leafOpen && !wide) {
        leafOpen = leafKeys = false;
        return true;
      }
      return false;
    }
    if (action.kind === "wheel") {
      moveLine(action.delta);
    } else {
      const index = leafRows.find(({ rect }) => contains(rect, cell))?.index;
      if (index !== undefined) {
        line = index;
        if (action.kind === "click") {
          goTo(index);
          if (!wide) {
            leafOpen = leafKeys = false;
          }
        }
      }
    }
    return true;
  }

  /** A paper leaf with the stations written by hand; the chosen one has a red arrow. */
  function drawStationLeaf(term: Terminal, area: Rect): void {
    leafArea = area;
    const list = written();
    drawBentBook(term, area);
    drawLeaf(term, area, false);
    writeByHand(term, area.x + 3, area.y + 1, text.t("ui.radio.leaf"), "bookInk", area.width - 5);
    const page = perLeaf();
    line = Math.max(0, Math.min(line, list.length - 1));
    const from = Math.floor(line / page) * page;
    if (!list.length) {
      writeByHand(
        term,
        area.x + 3,
        area.y + 3,
        text.t("ui.radio.leafEmpty"),
        "bookFaded",
        area.width - 5,
      );
    }
    const tuned = (station: RadioStation) =>
      scale()?.id === station.band && Math.abs(step - station.at) < station.width / 2;
    list.slice(from, from + page).forEach((station, offset) => {
      const index = from + offset;
      const row = area.y + 3 + offset * LEAF_ENTRY;
      const band = bands.find(({ id }) => id === station.band);
      const known = heard(station);
      const head = `${text.t(`ui.radio.${station.band}`)} ${stationFrequency(text, band, station)}`;
      // The keys and the mouse point at a station alike: a red arrow and a red line under it.
      const pointed = (index === line && leafKeys) || index === pointedRow;
      if (pointed) {
        writeByHand(term, area.x + 1, row, "→", "bookRed");
      }
      const end = writeByHand(
        term,
        area.x + 3,
        row,
        head,
        tuned(station) ? "bookRed" : "bookInk",
        area.width - 5,
      );
      if (pointed) {
        penLine(term, area.x + 3, row, end - area.x - 3, "bookRed");
      }
      writeByHand(
        term,
        area.x + 4,
        row + 1,
        known ? text.t(station.nameKey) : "???",
        known ? "bookFaded" : "bookRed",
        area.width - 6,
      );
      leafRows.push({ rect: { x: area.x, y: row, width: area.width, height: 2 }, index });
    });
    const pages = Math.ceil(list.length / page);
    if (pages > 1) {
      drawFolio(term, area, false, Math.floor(from / page) + 1);
    }
    if (leafKeys) {
      const hint = text.t("ui.radio.leafKeys");
      print(
        term,
        area.x + 2,
        area.y + area.height - 1,
        hint,
        "bookFaded",
        "bookPaper",
        area.width - 4,
      );
    }
  }

  /** On a small screen only a corner of the leaf peeks out from under the receiver. */
  function drawCorner(term: Terminal, x: number, y: number): void {
    const label = text.t("ui.radio.leafCorner");
    const width = [...label].length + 3;
    corner = { x: x - width + 1, y, width, height: 1 };
    fill(term, corner, "bookPaper");
    term.letter(corner.x, y, "◥", "bookFaded");
    print(term, corner.x + 2, y, label, "bookInk", "bookPaper");
  }

  function drawCase(term: Terminal, x: number, y: number): void {
    if (y >= 4) {
      const bar = { x: x + 14, y: y - 3, width: 50, height: 1 };
      term.tint(bar, [{ color: "knobGroove", opacity: 1, backgroundOnly: true, quarters: LOWER }]);
      term.tint({ ...bar, y: y - 2 }, [
        { color: "radioHandle", opacity: 1, backgroundOnly: true, quarters: UPPER },
      ]);
      for (const at of [bar.x, bar.x + bar.width - 2]) {
        fill(term, { x: at, y: y - 2, width: 2, height: 2 }, "radioHandle");
      }
      for (let part = 0; part < 8; part += 1) {
        const dot = y * 2 - 1 - part;
        term.tint(
          { x: x + 70 + Math.floor(part * 0.7), y: Math.floor(dot / 2), width: 1, height: 1 },
          [
            {
              color: "radioMast",
              opacity: part === 7 ? 1 : 0.75,
              backgroundOnly: true,
              quarters: dot % 2 ? LOWER : UPPER,
            },
          ],
        );
      }
    }
    const body = { x, y, width: WIDTH, height: HEIGHT };
    term.tint({ ...body, x: x + 2, y: y + 1 }, [{ color: "restDark", opacity: 0.75 }]);
    fill(term, body, "radioBody");
    drawSheetEdges(term, body, { light: "radioLight", dark: "radioDark" });
    drawRust(term, body, "radio", RUST);
    for (const at of [x, x + WIDTH - 1]) {
      term.tint({ x: at, y, width: 1, height: 1 }, [
        { color: "background", opacity: 1, backgroundOnly: true, quarters: UPPER },
      ]);
    }
    engrave(term, x + 4, y + 1, text.t("ui.radio.name"), "radioLabel");
    const kind = text.t("ui.radio.kind");
    engrave(term, x + WIDTH - 5 - [...kind].length, y + 1, kind, "radioFaint");
  }

  /** One lamp stands behind the left end of the dial, so its light thins out to the right. */
  function drawDial(term: Terminal, x: number, y: number): void {
    const dial = { x: x + 3, y: y + 2, width: WIDTH - 6, height: 8 };
    fill(term, dial, "dialBack");
    const left = x + SCALE_LEFT;
    const flicker = 0.94 + 0.06 * grain(5, Math.floor(now / 80), 0);
    const spot = (steps: number, at: number) => Math.round((at / steps) * (SCALE_WIDTH - 1));
    bands.forEach((entry, index) => {
      const row = y + 3 + index * 2;
      const active = index === band;
      for (let column = 1; column < dial.width - 1; column += 1) {
        const glow = flicker * (active ? 0.36 : 0.1) * (1 - (0.45 * column) / dial.width);
        term.tint({ x: dial.x + column, y: row, width: 1, height: 2 }, [
          { color: "dialGlow", opacity: Math.round(glow * 64) / 64, backgroundOnly: true },
        ]);
      }
      const ink: ColorId = active ? "dialLit" : "dialInk";
      const line: ColorId = active ? "dialLine" : "dialFaint";
      engrave(term, dial.x + 1, row + 1, text.t(`ui.radio.${entry.id}`), ink);
      const mega = entry.from >= 1000;
      engrave(
        term,
        left + SCALE_WIDTH + 1,
        row + 1,
        text.t(mega ? "ui.radio.megahertz" : "ui.radio.kilohertz"),
        line,
      );
      for (let column = 0; column < SCALE_WIDTH; column += 1) {
        term.letter(left + column, row + 1, column % 2 ? "─" : "┴", line);
      }
      for (const mark of entry.marks) {
        const label = String(mega ? mark / 1000 : mark);
        const at = left + spot(entry.steps, (mark - entry.from) / entry.step);
        const start = at - Math.floor((label.length - 1) / 2);
        engrave(term, Math.min(start, left + SCALE_WIDTH - label.length + 1), row, label, ink);
        term.letter(at, row + 1, "┼", ink);
      }
      for (const station of rules.stations) {
        if (station.band === entry.id && heard(station)) {
          term.letter(left + spot(entry.steps, station.at), row + 1, "▲", "hero");
        }
      }
    });
    const steps = scale()?.steps ?? 1;
    const half = Math.round((step / steps) * (SCALE_WIDTH - 1) * 2);
    const at = left + Math.floor(half / 2);
    const side = half % 2 ? RIGHT_HALF : LEFT_HALF;
    term.tint({ x: at, y: dial.y, width: 1, height: dial.height }, [
      { color: "dialPointer", opacity: 0.9, quarters: side },
    ]);
    // Two small clamps hold the pointer on its cord.
    for (const row of [dial.y, dial.y + dial.height - 1]) {
      const edge = row === dial.y ? UPPER : LOWER;
      const other = half % 2 ? at + 1 : at - 1;
      term.tint({ x: at, y: row, width: 1, height: 1 }, [
        { color: "dialPointer", opacity: 1, quarters: edge },
      ]);
      term.tint({ x: other, y: row, width: 1, height: 1 }, [
        { color: "dialPointer", opacity: 1, quarters: edge & (half % 2 ? LEFT_HALF : RIGHT_HALF) },
      ]);
    }
    areas = {
      power: { x: x + 48, y: y + 12, width: 9, height: 1 },
      scale: { x: left - 1, y: dial.y, width: SCALE_WIDTH + 2, height: dial.height },
      knob: { x: x + 60, y: y + 11, width: 13, height: 7 },
      west: { x: x + 56, y: y + 13, width: 3, height: 3 },
      east: { x: x + 74, y: y + 13, width: 3, height: 3 },
    };
  }

  /** The cloth over the speaker trembles with the sound. */
  function drawCloth(term: Terminal, x: number, y: number, clarity: number): void {
    const speaker = { x: x + 3, y: y + 11, width: 31, height: 7 };
    fill(term, speaker, "radioRecess");
    const loud = 0.25 + clarity * 0.75;
    for (let row = 0; row < speaker.height - 1; row += 1) {
      for (let column = 0; column < 29; column += 1) {
        const shake = loud * grain(9, column >> 1, Math.floor(now / 80) + row * 2);
        term.tint({ x: speaker.x + 1 + column, y: speaker.y + row, width: 1, height: 1 }, [
          { color: "radioClothDark", opacity: 1, backgroundOnly: true, quarters: LOWER },
          {
            color: "radioCloth",
            opacity: Math.round(shake * 24) / 32,
            backgroundOnly: true,
            quarters: LOWER,
          },
        ]);
      }
    }
  }

  /** The tuning eye: its dark wedge closes when a station comes through. */
  function drawEye(cells: HalfCells, clarity: number): void {
    const tremble = (grain(11, Math.floor(now / 80), 0) - 0.5) * 0.14;
    const wedge = (1 - clamp01(clarity + tremble)) * 1.25;
    disc(cells, 41, 26, 5, (dx, dy, far) => {
      if (far > 4.42 || far < 1.2) {
        cells.dot(41 + dx, 26 + dy, "eyeGlass");
        return;
      }
      if (Math.abs(Math.atan2(dy, dx) - Math.PI / 2) < wedge) {
        cells.dot(41 + dx, 26 + dy, "eyeOpen");
        return;
      }
      cells.dot(41 + dx, 26 + dy, "eyeLight");
      cells.dot(41 + dx, 26 + dy, "eyeShut", clamp01((far - 1) / 5));
    });
  }

  /** The ribs and the notch turn with the pointer. */
  function drawKnob(cells: HalfCells): void {
    const cx = 66;
    const cy = 28;
    const radius = 6;
    const angle = -Math.PI / 2 + (step / (scale()?.steps ?? 1)) * TAU * 2.5;
    disc(cells, cx, cy, radius + 1, (dx, dy) => cells.dot(cx + dx, cy + dy, "eyeGlass"));
    disc(cells, cx, cy, radius, (dx, dy, far) => {
      const light = (-dx - dy) / (radius * 2.8);
      if (far > radius - 1.6) {
        const rib = Math.floor(((Math.atan2(dy, dx) - angle + TAU * 4) / TAU) * 22) % 2;
        cells.dot(cx + dx, cy + dy, rib ? "knobRib" : "knobGroove");
        cells.dot(cx + dx, cy + dy, "whiteLight", Math.max(0, light) * 0.2);
        return;
      }
      cells.dot(cx + dx, cy + dy, "knobFace");
      cells.dot(cx + dx, cy + dy, light > 0 ? "whiteLight" : "restDark", Math.abs(light) * 0.28);
    });
    for (let at = 2; at < radius - 1; at += 1) {
      const dx = Math.round(Math.cos(angle) * at);
      const dy = Math.round(Math.sin(angle) * at);
      cells.dot(cx + dx, cy + dy, "knobNotch");
    }
  }

  function drawKeys(term: Terminal, x: number, y: number): void {
    const power = { x: x + 48, y: y + 12, width: 9, height: 1 };
    const pressed = hold === "power";
    fill(term, power, pressed ? "radioKeyDown" : "radioKey");
    const name = text.t("ui.radio.power");
    const middle = Math.floor((power.width - [...name].length) / 2);
    engrave(term, power.x + middle, power.y, name, pressed ? "dialLit" : "radioPower");
    term.letter(x + 48, y + 14, "●", "padAlarm");
    engrave(term, x + 50, y + 14, text.t("ui.radio.on"), "radioFaint");
    bandKeys = bands.map(({ id }, index) => {
      const key = { x: x + 36 + index * 7, y: y + 17, width: 6, height: 1 };
      const down = index === band;
      fill(term, key, down ? "radioKeyDown" : "radioKey");
      if (!down) {
        // A key that is not pressed stands above the case.
        term.tint({ ...key, y: key.y - 1 }, [
          { color: "radioKeyLight", opacity: 1, backgroundOnly: true, quarters: LOWER },
        ]);
      }
      const label = text.t(`ui.radio.${id}`);
      const start = key.x + Math.floor((key.width - [...label].length) / 2);
      engrave(term, start, key.y, label, down ? "dialLit" : "radioKeyText");
      return key;
    });
    const way = direction();
    term.letter(x + 57, y + 14, "◄", way < 0 ? "dialLine" : "radioFaint");
    term.letter(x + 75, y + 14, "►", way > 0 ? "dialLine" : "radioFaint");
  }

  /** What comes out of the speaker, what the Courier thinks of it, and the keys. */
  function drawAir(term: Terminal, area: Rect): void {
    const { x, y, width } = area;
    fill(term, area, "background");
    const caught = reception();
    const clear = caught && caught.clarity > AUDIBLE ? caught : undefined;
    const tone: ColorId = !clear ? "faint" : clear.clarity > 0.7 ? "text" : "dim";
    term.put(x + 1, y, "♪", clear ? "ok" : "faint", "background");
    const lines = clear
      ? speech(stationWords(text, content, game, clear.station), clear.clarity, width - 6, 2)
      : [hiss(width - 6)];
    lines.forEach((line, row) => print(term, x + 3, y + row, line, tone, "background"));
    const known = caught && caught.clarity > AUDIBLE && heard(caught.station) && caught.station;
    if (known) {
      print(term, x + 3, y + 2, text.t(known.thoughtKey), "item", "background", width - 4);
      const note = text.t("ui.radio.known", { name: known.nameKey });
      printRight(term, x + width - 2, y + 3, note, "faint", "background");
    } else if (!clear && silent()) {
      const { from, to } = silent()!.hours!;
      const note = text.t("ui.radio.silent", { from: clockTime(from), to: clockTime(to) });
      print(term, x + 3, y + 2, note, "dim", "background", width - 4);
    } else if (depth > 0) {
      const deaf = !scale()?.depth[depth];
      const note = text.t(deaf ? "ui.radio.deaf" : "ui.radio.weak");
      print(term, x + 3, y + 2, note, "dim", "background", width - 4);
    }
    let at = x + 3;
    for (const hint of ["tune", "band", "leaf", "off"]) {
      const key = text.t(`ui.radio.hint.${hint}.key`);
      const label = ` ${text.t(`ui.radio.hint.${hint}`)}`;
      print(term, at, y + 4, key, "text", "background");
      print(term, at + [...key].length, y + 4, label, "dim", "background");
      at += [...key, ...label].length + 3;
    }
  }

  /** Words through noise: each letter survives with the chance of the current clarity. */
  function speech(words: string, clarity: number, width: number, rows: number): string[] {
    const letters = [...words];
    const spoken = moving ? Math.floor(now / 60) % (letters.length + 30) : letters.length;
    const tick = Math.floor(now / 240);
    let index = 0;
    return wrapText(letters.slice(0, Math.max(1, spoken)).join(""), width)
      .map((line) =>
        [...line]
          .map((ch) => {
            index += 1;
            if (ch === " " || clarity >= 0.97) {
              return ch;
            }
            const lost = grain(77, index, Math.floor((tick + index) / 5)) > clarity * 0.95;
            return lost ? (grain(78, index, tick) > 0.5 ? "░" : "·") : ch;
          })
          .join(""),
      )
      .slice(-rows);
  }

  function hiss(width: number): string {
    const tick = Math.floor(now / 160);
    let line = "";
    for (let column = 0; column < width; column += 1) {
      const value = grain(31, column, tick) * smoothNoise(32, column / 5, tick / 3);
      line += value > 0.5 ? "▒" : value > 0.36 ? "░" : value > 0.2 ? "·" : " ";
    }
    return line;
  }
}

/** Every dot of a circle. A little over the radius: otherwise single dots stick out on its sides. */
function disc(
  cells: HalfCells,
  cx: number,
  cy: number,
  radius: number,
  paint: (dx: number, dy: number, far: number) => void,
): void {
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const far = Math.sqrt(dx * dx + dy * dy);
      const inside =
        cx + dx >= 0 && cx + dx < cells.width && cy + dy >= 0 && cy + dy < cells.height;
      if (far <= radius + 0.42 && inside) {
        paint(dx, dy, far);
      }
    }
  }
}
