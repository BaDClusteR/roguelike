import type { Translator } from "../../i18n";
import type { CameraCommand, TerminalCommand } from "../../sim/commands/command";
import type { Point } from "../../sim/core/geometry";
import { step } from "../../sim/core/geometry";
import { calendarAt } from "../../sim/core/calendar";
import { cellIndex, isInBounds } from "../../sim/core/grid";
import type { Game } from "../../sim/game";
import { hackGranted, hackLockedUntil } from "../../sim/security/rules";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { ContentRegistry } from "../../sim/templates";
import {
  terminalActionState,
  terminalAccess,
  terminalAt,
  terminalDoor,
  terminalFlag,
  visibleMail,
} from "../../sim/terminal/terminal";
import type { TerminalAction, TerminalMail } from "../../sim/terminal/types";
import { cameraFeeds, surveillanceVision } from "../../sim/terminal/surveillance";
import type { SurveillanceView } from "../../sim/terminal/surveillance";
import { facilityRoomAt } from "../../sim/world/facility";
import type { InputAction } from "../input/input";
import { formatGameDate } from "../game-time";
import { dispatchSender, scriptText, staffName } from "../script-text";
import type { ColorId, Terminal } from "../terminal";
import { centered, contains, frame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawLogin } from "../widgets/login-card";
import type { LoginOwner } from "../widgets/login-card";
import { cyrillicLetter } from "../input/cyrillic";
import { staffBadges } from "../../sim/world/staff-badges";
import { staffPatronymic, traceStaff } from "../../sim/world/traces";
import { drawPopup } from "../widgets/popup";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight, wrapText } from "../widgets/text";
import { drawTerminalKeys } from "../widgets/terminal-keys";
import { drawCameraPicture, STATIC_STEP_MS } from "../camera-static";
import type { RunClock } from "../clock";
import type { Screen } from "./screen-stack";

type TerminalInput =
  TerminalCommand | CameraCommand | { type: "endInteraction" | "hackStart"; actor: number };
export type AnimateTerminalText = (
  ms: number,
  paint: (progress: number | undefined) => void,
) => () => void;
export type BlinkTerminalCursor = (
  halfPeriod: number,
  paint: (visible: boolean) => void,
) => () => void;

export interface SurveillanceDisplay {
  draw(term: Terminal, area: Rect, origin: Point, feed: SurveillanceView): void;
  /** Moves the static on the screen. */
  readonly run?: RunClock;
  describe(point: Point, width: number, feed: SurveillanceView): string;
}

const PASSWORD_CURSOR_HALF_PERIOD_MS = 500;
const SHAKE_MS = 420;
const HELLO_MS = 1300;
const accessPopupStyle = {
  background: "terminalDialog",
  border: "terminalError",
  foreground: "hero",
} as const;

function mailOrder(date: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}): number {
  return (((date.year * 12 + date.month) * 31 + date.day) * 24 + date.hour) * 60 + date.minute;
}

export function createTerminalScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: TerminalInput) => ReturnType<Game["execute"]>,
  animate?: AnimateTerminalText,
  blinkCursor?: BlinkTerminalCursor,
  display?: SurveillanceDisplay,
): Screen {
  let panel: "mail" | "body" | "actions" = "mail";
  let mailIndex = 0;
  let actionIndex = 0;
  let pointer: Point | undefined;
  let watching = false;
  let recognizing = false;
  let recognized: Point | undefined;
  let cameraFrame: { area: Rect; origin: Point; feed: SurveillanceView } | undefined;
  let staticClock: number | undefined;
  let stopStatic: (() => void) | undefined;
  let bodyOffset = 0;
  let bodyPage = 1;
  let bodyMax = 0;
  let scrollClick: ReturnType<typeof drawScrollbar>;
  let mailScroll: ReturnType<typeof drawScrollbar>;
  let visibleMailRows: (number | undefined)[] = [];
  let mailOffset = 0;
  let revealMail = false;
  let status: { label: string; error: boolean } | undefined;
  let statusCount = Infinity;
  let cancelStatus: (() => void) | undefined;
  let confirmation: TerminalAction | undefined;
  let mailArea: Rect | undefined;
  let actionsArea: Rect | undefined;
  let bodyArea: Rect | undefined;
  let actionStart = 0;
  let password = "";
  /** The last answer of the login screen and how far it has played. */
  let reply:
    { readonly mode: "bad" | "good"; readonly typed: number; progress: number } | undefined;
  let tries = 0;
  let cancelReply: (() => void) | undefined;
  let cursorVisible = true;
  let cancelCursor: (() => void) | undefined;
  let shortcuts: { area: Rect; act: () => void }[] = [];

  function runStatic(shown: boolean): void {
    if (shown) {
      stopStatic ??= display?.run?.((ms) => {
        staticClock = ms;
      }, STATIC_STEP_MS);
    } else {
      stopStatic?.();
      stopStatic = staticClock = undefined;
    }
  }

  function correspondent(letter: TerminalMail) {
    const { senderKey, personal, sender: explicit } = letter;
    const { core, location } = game.state;
    if (explicit) {
      return { name: dispatchSender(text, content, game.state, letter) };
    }
    const interaction = core.interaction;
    const owner =
      interaction?.kind === "terminal" && location.entities[interaction.entityId]?.staff;
    if (personal && owner) {
      const plan = core.world?.facilities?.[owner.facility]?.traces;
      const sender = plan?.staff.find(({ id }) => id !== owner.id) ?? plan?.staff[0];
      const name =
        sender && staffName(content, game.state, text, { facility: owner.facility, id: sender.id });
      if (name && sender) {
        return {
          name: name.forms.nom,
          params: {
            sender: {
              kind: "staff",
              staff: { facility: owner.facility, id: sender.id },
              field: "name",
            },
            recipient: { kind: "staff", staff: owner, field: "name" },
          } as const,
        };
      }
    }
    return { name: text.t(senderKey) };
  }

  function data() {
    const state = game.state;
    const { core, location } = state;
    const interaction = core.interaction;
    if (interaction?.kind !== "terminal") {
      return;
    }
    const device = location.entities[interaction.entityId];
    const terminal = terminalAt(content, device);
    if (!terminal) {
      return;
    }
    const context = { content, state, subject: location.entities[core.playerId] };
    const id = interaction.terminalId;
    const allowed = terminalAccess(id, terminal, context);
    const cameras = allowed && terminal.surveillance ? cameraFeeds(location) : [];
    const actions =
      allowed && !terminal.surveillance
        ? terminal.actions.filter((action) => terminalActionState(id, action, context) !== "done")
        : [];
    const mail = allowed
      ? visibleMail(id, terminal, context).filter((letter) => !letter.personal || !!device?.staff)
      : [];
    const journal = terminal.chronological
      ? mail
          .filter(({ id }) => id.startsWith("incident.log."))
          .sort((a, b) => mailOrder(a.date) - mailOrder(b.date))
      : [];
    const last = journal.at(-1);
    if (last) {
      const personal = mail.filter(({ id }) => !id.startsWith("incident.log."));
      mail.splice(0, mail.length, ...personal, {
        ...last,
        senderKey: "incident.system",
        subjectKey: "incident.systemLog",
        date: calendarAt(last.date, 4 * 60 * TICKS_PER_SECOND),
      });
    }
    return {
      terminal,
      id,
      device,
      actor: core.playerId,
      context,
      allowed,
      passwordLocked: !allowed && terminal.protection?.password === true,
      canHack: !!terminal.protection && !hackGranted(id, context),
      lockTicks: Math.max(0, hackLockedUntil(id, core) - core.time),
      mail: mail.sort((a, b) => mailOrder(b.date) - mailOrder(a.date)),
      journal: last ? { id: last.id, entries: journal } : undefined,
      actions,
      cameras,
    };
  }
  type Current = NonNullable<ReturnType<typeof data>>;

  /** Whose face the login screen shows: a person of the story or one of the staff. */
  function terminalOwner({ terminal, device }: Current): LoginOwner | undefined {
    const { owner } = terminal;
    if (owner) {
      return {
        surname: text.t(owner.surnameKey),
        name: text.t(owner.nameKey),
        job: text.t(owner.jobKey),
        face: owner.face,
      };
    }
    const ref = device?.staff;
    const plan = ref && game.state.core.world?.facilities?.[ref.facility]?.traces;
    const entry = ref && traceStaff(content, ref, plan);
    const site = ref && content.facilities?.find(({ id }) => id === ref.facility);
    if (!plan || !entry || !site) {
      return;
    }
    const { person, job } = entry;
    const first = text.t(person.name);
    const middle = staffPatronymic(content, person, plan);
    const badge = staffBadges(plan, content, game.state.core.meta.worldSeed, site).get(person.id);
    if (!badge) {
      return;
    }
    const { hair, skin, clothing } = badge;
    const head = text.t("trace.name.gender", { first }) === "f" ? "long" : "short";
    return {
      surname: text.t(person.surname),
      name: middle ? `${first} ${text.t(middle)}` : first,
      job: text.t(job.title),
      face: { head, hair, skin, clothing },
    };
  }

  function acceptsPassword(current: Current | undefined): boolean {
    return !!current?.passwordLocked && current.lockTicks === 0 && !greeting();
  }

  /** The terminal has opened and says hello before it shows the letters. */
  const greeting = () => reply?.mode === "good";

  function answer(mode: "bad" | "good", typed: number): void {
    cancelReply?.();
    cancelReply = undefined;
    const next = { mode, typed, progress: animate ? 0 : 1 };
    reply = mode === "good" && !animate ? undefined : next;
    cancelReply = animate?.(mode === "bad" ? SHAKE_MS : HELLO_MS, (progress) => {
      if (reply !== next) {
        return;
      }
      next.progress = progress ?? 1;
      if (progress === undefined && mode === "good") {
        reply = undefined;
      }
    });
  }

  function stopCursor(): void {
    cancelCursor?.();
    cancelCursor = undefined;
    cursorVisible = true;
  }

  function restartCursor(): void {
    stopCursor();
    if (acceptsPassword(data())) {
      cancelCursor = blinkCursor?.(PASSWORD_CURSOR_HALF_PERIOD_MS, (visible) => {
        cursorVisible = visible;
      });
    }
  }

  function paintStatus(label: string | undefined, error = false) {
    const next = label ? { label, error } : undefined;
    status = next;
    cancelStatus?.();
    cancelStatus = undefined;
    statusCount = Infinity;
    if (next && animate) {
      const length = [...next.label].length;
      statusCount = 0;
      cancelStatus = animate(Math.min(820, 17 * length), (progress) => {
        if (status === next) {
          statusCount = progress === undefined ? Infinity : Math.ceil(length * progress);
        }
      });
    }
  }

  function setStatus(key: string | undefined, error = false) {
    paintStatus(key && text.t(key), error);
  }

  function send(command: TerminalInput): boolean {
    const result = execute(command);
    setStatus(
      result.ok
        ? result.events.find((entry) => entry.type === "terminalActionCompleted")?.resultKey
        : (result.messageKey ?? result.reason),
      !result.ok,
    );
    return result.ok;
  }

  function submitPassword(current: Current): void {
    if (!password) {
      return;
    }
    const value = password;
    const typed = [...value].length;
    password = "";
    const opened = send({ type: "terminalPassword", actor: current.actor, password: value });
    if (!opened) {
      tries += 1;
    }
    answer(opened ? "good" : "bad", typed);
    restartCursor();
  }

  function drawAccessNotice(term: Terminal, message: string, title?: string): void {
    const width = Math.min(52, term.cols - 4);
    const lines = wrapText(message, width - 8);
    const area = centered(term, width, lines.length + 4);
    const body = drawPopup(term, area, { ...accessPopupStyle, title });
    lines.forEach((line, row) => {
      const x = body.x + Math.floor((body.width - [...line].length) / 2);
      print(term, x, body.y + row, line, "hero", accessPopupStyle.background);
    });
  }

  function selectMail(current: Current, index: number, focus: "mail" | "body") {
    const letter = current.mail[index];
    if (letter) {
      if (mailIndex !== index) {
        bodyOffset = 0;
      }
      mailIndex = index;
      revealMail = true;
      panel = focus;
      send({ type: "terminalReadMail", actor: current.actor, mail: letter.id });
    }
  }

  function cameraCommand(current: Current, turn: CameraCommand["turn"]): boolean {
    const camera = current.cameras[mailIndex];
    if (!camera || !display) {
      return false;
    }
    const result = execute({ type: "cameraTurn", actor: current.actor, camera: camera.id, turn });
    if (!result.ok) {
      setStatus(result.messageKey ?? result.reason, true);
      return false;
    }
    if (turn === "observe") {
      paintStatus(text.t("surveillance.connected", { channel: camera.channel }));
    } else if (turn === 0) {
      setStatus("surveillance.frame");
    }
    return true;
  }

  function selectCamera(current: Current, index: number, show = watching): void {
    if (!current.cameras[index]) {
      return;
    }
    if (!watching || index !== mailIndex) {
      recognizing = false;
      recognized = undefined;
    }
    if (watching && index === mailIndex) {
      return;
    }
    mailIndex = index;
    revealMail = true;
    if (show) {
      watching = cameraCommand(current, "observe");
      recognized = undefined;
    }
  }

  function cameraInput(current: Current, action: InputAction): boolean {
    if (action.type === "move" && !recognizing) {
      pointer = undefined;
      if (action.direction === "north" || action.direction === "south") {
        const count = current.cameras.length;
        if (count) {
          selectCamera(
            current,
            (mailIndex + (action.direction === "north" ? -1 : 1) + count) % count,
          );
        }
      } else if (watching && (action.direction === "west" || action.direction === "east")) {
        cameraCommand(current, action.direction === "west" ? -1 : 1);
      }
      return true;
    }
    if (watching && action.type === "wait") {
      cameraCommand(current, 0);
      return true;
    }
    if (watching && action.type === "inspect") {
      recognizing = !recognizing;
      recognized = undefined;
      setStatus(recognizing ? "surveillance.recognitionOn" : "surveillance.recognitionOff");
      return true;
    }
    const frame = cameraFrame;
    if (!recognizing || !frame || !display) {
      return false;
    }
    const point =
      action.type === "move" || action.type === "panCamera"
        ? step(recognized ?? frame.feed.origin, action.direction)
        : action.type === "pointer" &&
            (action.kind === "move" || action.kind === "click") &&
            contains(frame.area, action.cell)
          ? {
              x: frame.origin.x + action.cell.x - frame.area.x,
              y: frame.origin.y + action.cell.y - frame.area.y,
            }
          : undefined;
    if (!point) {
      return false;
    }
    if (
      !isInBounds(game.state.location, point) ||
      !contains(frame.area, {
        x: point.x - frame.origin.x + frame.area.x,
        y: point.y - frame.origin.y + frame.area.y,
      })
    ) {
      return true;
    }
    if (point.x !== recognized?.x || point.y !== recognized?.y) {
      recognized = point;
      const label = display.describe(point, frame.area.width, frame.feed);
      paintStatus(label || undefined);
    }
    return true;
  }

  function activate(current: Current) {
    if (current.terminal.surveillance) {
      selectCamera(current, mailIndex, true);
    } else if (panel === "mail") {
      selectMail(current, mailIndex, "body");
    } else if (panel === "actions") {
      const action = current.actions[actionIndex];
      if (!action) {
        return;
      }
      if (
        action.confirm &&
        terminalActionState(current.id, action, current.context) === "ready" &&
        confirmation?.id !== action.id
      ) {
        confirmation = action;
        return;
      }
      const confirmed = confirmation?.id === action.id;
      confirmation = undefined;
      send({
        type: "terminalAction",
        actor: current.actor,
        action: action.id,
        ...(confirmed ? { confirmed: true } : {}),
      });
      if (data()?.actions.length === 0 && current.mail.length) {
        panel = "mail";
      }
    }
  }

  function exit(current: Current) {
    if (confirmation) {
      confirmation = undefined;
    } else if (watching) {
      watching = false;
      recognizing = false;
      recognized = undefined;
      cameraFrame = undefined;
      setStatus(undefined);
    } else if (panel === "body") {
      panel = "mail";
    } else {
      execute({ type: "endInteraction", actor: current.actor });
    }
  }

  function switchPanel(current: Current) {
    if (panel === "body") {
      panel = "mail";
    } else if (current.mail.length && current.actions.length) {
      panel = panel === "mail" ? "actions" : "mail";
    }
  }

  function scrollBody(lines: number) {
    bodyOffset = Math.max(0, Math.min(bodyMax, bodyOffset + lines));
  }

  return {
    acceptsTab: true,
    get acceptsText() {
      return acceptsPassword(data());
    },
    crt: true,
    onEnter() {
      const current = data();
      if (current?.cameras.length) {
        selectCamera(current, 0, true);
      } else {
        restartCursor();
      }
    },
    onCover() {
      stopCursor();
      runStatic(false);
    },
    onReveal: restartCursor,
    onExit() {
      stopCursor();
      runStatic(false);
      cancelStatus?.();
      cancelReply?.();
    },
    onAction(action) {
      const current = data();
      if (!current) {
        return;
      }
      if (greeting()) {
        // Nobody has to wait for the greeting to end.
        if (action.type === "confirm" || action.type === "cancel") {
          cancelReply?.();
          cancelReply = reply = undefined;
        }
        return;
      }
      if (action.type === "pointer" && action.kind === "click") {
        const shortcut = shortcuts.find(({ area }) => contains(area, action.cell));
        if (shortcut) {
          shortcut.act();
          return;
        }
      }
      if (action.type === "cancel") {
        if (current.terminal.surveillance && recognizing) {
          cameraInput(current, { type: "inspect" });
          return;
        }
        exit(current);
        return;
      }
      if (!current.allowed && current.lockTicks > 0) {
        return;
      }
      if (
        !confirmation &&
        current.canHack &&
        (action.type === "openCharacter" ||
          (action.type === "text" &&
            (action.code === "KeyH" || /^[hH]$/u.test(action.text)) &&
            !current.passwordLocked) ||
          // Every letter belongs to the password there.
          (current.passwordLocked && action.type === "switchPanel"))
      ) {
        send({ type: "hackStart", actor: current.actor });
        return;
      }
      if (acceptsPassword(current)) {
        if (action.type === "text" && password.length < 256) {
          // The refusal needs no button: the next letter simply starts a new try.
          reply = undefined;
          password += cyrillicLetter(action) ?? action.text.toUpperCase();
          restartCursor();
        } else if (action.type === "editText" && action.key === "backspace") {
          password = [...password].slice(0, -1).join("");
          restartCursor();
        } else if (action.type === "confirm") {
          submitPassword(current);
        }
        return;
      }
      if (!current.allowed) {
        return;
      }
      if (action.type === "pointer" && action.kind !== "wheel") {
        pointer = action.kind === "leave" ? undefined : action.cell;
      }
      if (current.terminal.surveillance && cameraInput(current, action)) {
        return;
      }
      if (action.type === "confirm") {
        activate(current);
      } else if (confirmation) {
        return;
      } else if (
        action.type === "switchPanel" ||
        (panel === "body" && action.type === "move" && action.direction === "west")
      ) {
        switchPanel(current);
      } else if (
        action.type === "move" &&
        (action.direction === "north" || action.direction === "south")
      ) {
        pointer = undefined;
        const delta = action.direction === "north" ? -1 : 1;
        if (panel === "mail") {
          if (delta > 0 && mailIndex + 1 >= current.mail.length && current.actions.length) {
            panel = "actions";
            actionIndex = 0;
          } else if (delta < 0 && mailIndex === 0 && current.actions.length) {
            panel = "actions";
            actionIndex = current.actions.length - 1;
          } else if (current.mail.length) {
            selectMail(
              current,
              (mailIndex + delta + current.mail.length) % current.mail.length,
              "mail",
            );
          }
        } else if (panel === "body") {
          scrollBody(delta);
        } else if (delta < 0 && actionIndex === 0 && current.mail.length) {
          selectMail(current, current.mail.length - 1, "mail");
        } else if (delta > 0 && actionIndex === current.actions.length - 1 && current.mail.length) {
          selectMail(current, 0, "mail");
        } else if (current.actions.length) {
          actionIndex = (actionIndex + delta + current.actions.length) % current.actions.length;
        }
      } else if (action.type === "scrollText") {
        if (panel === "body") {
          scrollBody(action.delta * bodyPage);
        } else if (panel === "mail" && mailArea) {
          mailOffset += action.delta * (action.line ? 1 : mailArea.height);
        }
      } else if (action.type === "pointer") {
        if (action.kind === "leave") {
          return;
        }
        const cell = action.cell;
        const mailScrollDelta =
          action.kind === "click"
            ? mailScroll?.(cell)
            : action.kind === "move" && action.dragFrom
              ? mailScroll?.(cell, action.dragFrom)
              : undefined;
        if (mailScrollDelta !== undefined) {
          mailOffset += mailScrollDelta;
        } else if (action.kind === "move" && action.dragFrom && panel === "body") {
          scrollBody(scrollClick?.(cell, action.dragFrom) ?? 0);
        } else if (action.kind === "wheel" && bodyArea && contains(bodyArea, cell)) {
          scrollBody(action.delta * 3);
        } else if (mailArea && contains(mailArea, cell)) {
          const index = visibleMailRows[cell.y - mailArea.y];
          if (action.kind === "wheel") {
            mailOffset += action.delta * 3;
          } else if (index !== undefined && action.kind === "click") {
            if (current.terminal.surveillance) {
              selectCamera(current, index, true);
            } else {
              selectMail(current, index, "mail");
            }
          }
        } else if (actionsArea && contains(actionsArea, cell)) {
          const index = actionStart + cell.y - actionsArea.y;
          if (current.actions[index]) {
            if (action.kind === "click") {
              panel = "actions";
              actionIndex = index;
              activate(current);
            }
          }
        } else if (action.kind === "click" && bodyArea && contains(bodyArea, cell)) {
          if (panel !== "body") {
            selectMail(current, mailIndex, "body");
          } else {
            scrollBody(scrollClick?.(cell) ?? 0);
          }
        }
      }
    },
    render(term) {
      const current = data();
      if (!current || term.cols < 44 || term.rows < 15) {
        return;
      }
      const { terminal, id, context, mail, actions, cameras } = current;
      const hasList = mail.length > 0 || terminal.surveillance;
      const { cols, rows } = term;
      const footer = rows - 4;
      const put = (
        x: number,
        y: number,
        value: string,
        color: ColorId = "tech",
        width = cols - x - 1,
        bg: ColorId = "techBg",
      ) => print(term, x, y, value, color, bg, width);
      for (let y = 0; y < rows; y += 1) {
        put(0, y, " ".repeat(cols), "tech", cols);
      }
      frame(term, { x: 0, y: 0, width: cols, height: rows }, "techDim", "techBg");
      const service = text.t("ui.terminal.service", {
        time: formatGameDate(game.state.core.time, content.calendar).time,
      });
      put(2, 0, ` ${text.t(terminal.nameKey)} `, "tech", cols - service.length - 7);
      printRight(term, cols - 3, 0, ` ${service} `, "techDim", "techBg");
      put(1, footer, "─".repeat(cols - 2), "techDim");
      if (!mail.length && actions.length) {
        panel = "actions";
      }
      const keys: { label: readonly [string, string]; act: () => void }[] = [];
      const addKey = (key: string, label: string, act: () => void) =>
        keys.push({ label: [key, text.t(label)], act });
      if (greeting()) {
        shortcuts = [];
      } else if (current.allowed) {
        if ((mail.length && actions.length) || panel === "body") {
          addKey("Tab", "ui.terminal.keyPanel", () => switchPanel(current));
        }
        if (terminal.surveillance && watching) {
          if (!recognizing) {
            addKey("←/→", "surveillance.turn", () => cameraCommand(current, 1));
            addKey("↑/↓", "surveillance.switch", () =>
              selectCamera(current, (mailIndex + 1) % cameras.length),
            );
          }
          addKey("Пробел", "surveillance.wait", () => cameraInput(current, { type: "wait" }));
          addKey("X", "surveillance.inspect", () => cameraInput(current, { type: "inspect" }));
        } else if (panel !== "body" && (actions.length || mail.length || cameras.length)) {
          addKey(
            "Enter",
            terminal.surveillance
              ? "surveillance.open"
              : panel === "mail"
                ? "ui.terminal.keyRead"
                : "ui.terminal.keyRun",
            () => activate(current),
          );
        }
      } else if (current.passwordLocked && current.lockTicks === 0) {
        addKey("Enter", "ui.terminal.keyPassword", () => submitPassword(current));
      }
      if (current.canHack && current.lockTicks === 0) {
        addKey(current.passwordLocked ? "Tab" : "H", "ui.terminal.keyRootkit", () =>
          send({ type: "hackStart", actor: current.actor }),
        );
      }
      addKey(
        "Esc",
        watching || panel === "body" ? "ui.terminal.keyBack" : "ui.terminal.keyExit",
        () => exit(current),
      );
      shortcuts = drawTerminalKeys(
        term,
        footer + 2,
        keys.map(({ label }) => label),
      ).map((area, index) => ({ area, act: keys[index]!.act }));
      const statusLine = confirmation
        ? text.t("ui.terminal.confirm", { action: confirmation.nameKey })
        : status
          ? [...status.label].slice(0, statusCount).join("")
          : "";
      if (statusLine && current.allowed) {
        put(
          2,
          footer + 1,
          `› ${statusLine}`,
          status?.error && !confirmation ? "terminalError" : "tech",
        );
      }
      if (current.passwordLocked || greeting()) {
        const level = terminal.protection?.level;
        const lockout = (level && content.hackLevels?.[level]?.lockoutTicks) || current.lockTicks;
        const locked = current.lockTicks > 0 && !greeting();
        drawLogin(
          term,
          text,
          { x: 2, y: 2, width: cols - 4, height: footer - 3 },
          text.t(terminal.nameKey),
          terminalOwner(current),
          {
            mode: locked ? "locked" : (reply?.mode ?? "wait"),
            typed: reply ? reply.typed : [...password].length,
            progress: reply?.progress ?? 1,
            cursor: cursorVisible,
            tries,
            secondsLeft: Math.ceil(current.lockTicks / TICKS_PER_SECOND),
            blocked: current.lockTicks / Math.max(1, lockout),
          },
        );
        return;
      }
      if (!current.allowed) {
        if (current.lockTicks > 0) {
          drawAccessNotice(
            term,
            text.t("ui.hack.locked", {
              seconds: Math.ceil(current.lockTicks / TICKS_PER_SECOND),
            }),
            text.t("ui.terminal.lockedTitle"),
          );
          return;
        }
        drawAccessNotice(term, text.t(terminal.deniedKey ?? "command.terminalDenied"));
        return;
      }

      mailIndex = Math.max(0, Math.min(mailIndex, Math.max(mail.length, cameras.length) - 1));
      actionIndex = Math.max(0, Math.min(actionIndex, actions.length - 1));
      if (!actions.length && panel === "actions") {
        panel = "mail";
      }
      const left = hasList ? Math.floor(cols * 0.43) : cols - 1;
      const split = mail.length && actions.length ? Math.floor(footer * 0.59) : footer;
      const actionsY = mail.length ? split + 3 : 3;
      const leftWidth = left - 3;
      const mailRows = Math.max(1, split - 3);
      const actionRows = Math.max(1, footer - actionsY);
      actionStart = Math.min(actionIndex, Math.max(actionStart, actionIndex - actionRows + 1));
      mailArea = hasList ? { x: 1, y: 3, width: left - 1, height: mailRows } : undefined;
      actionsArea = actions.length
        ? { x: 2, y: actionsY, width: leftWidth, height: actionRows }
        : undefined;
      bodyArea = undefined;
      cameraFrame = undefined;
      scrollClick = undefined;
      mailScroll = undefined;
      visibleMailRows = [];

      if (mailArea) {
        for (let y = 1; y < footer; y += 1) {
          put(left, y, y === split ? "┤" : "│", panel === "body" ? "tech" : "techDim");
        }
        if (actions.length) {
          put(1, split, "─".repeat(left - 1), "techDim");
        }
        put(
          2,
          1,
          text.t(terminal.surveillance ? "surveillance.sources" : "ui.terminal.inbox", {
            count: mail.length,
          }),
          panel === "mail" ? "tech" : "techDim",
        );
      }
      if (actionsArea) {
        put(
          2,
          actionsY - 2,
          text.t("ui.terminal.actions"),
          panel === "actions" ? "tech" : "techDim",
        );
      }
      if (!mail.length && !actions.length && !cameras.length) {
        put(
          2,
          3,
          text.t(terminal.surveillance ? "surveillance.empty" : "ui.terminal.noActions"),
          "techDim",
        );
      }
      if (mailArea) {
        const area = mailArea;
        const lines: ({ index: number; value: string; metadata: boolean } | undefined)[] = [];
        let activeStart = 0;
        let activeEnd = 0;
        const { location } = game.state;
        const entries = terminal.surveillance
          ? cameras.map(({ channel, position }) => ({
              header: text.t("surveillance.channel", { channel }),
              title: text.t(
                content.roomRoles?.[
                  facilityRoomAt(location, cellIndex(position, location.width))?.role ?? ""
                ]?.nameKey ?? "surveillance.passage",
              ),
            }))
          : mail.map((letter) => {
              const { day, month } = letter.date;
              const date = `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}`;
              const unread = game.state.core.flags?.[terminalFlag(id, "mail", letter.id)] !== true;
              const subject = text.t(letter.subjectKey);
              return {
                header: `${date}  ${correspondent(letter).name}`,
                title: unread ? `${text.t("ui.terminal.unread")} ${subject}` : subject,
              };
            });
        entries.forEach(({ header, title }, index) => {
          if (index > 0) {
            lines.push(undefined);
          }
          if (index === mailIndex) {
            activeStart = lines.length;
          }
          const chars = [...header];
          const value =
            chars.length > leftWidth ? `${chars.slice(0, leftWidth - 1).join("")}…` : header;
          lines.push({ index, value, metadata: true });
          for (const line of wrapText(title, leftWidth)) {
            lines.push({ index, value: line, metadata: false });
          }
          if (index === mailIndex) {
            activeEnd = lines.length;
          }
        });
        if (revealMail) {
          if (activeStart < mailOffset || activeEnd - activeStart > area.height) {
            mailOffset = activeStart;
          } else if (activeEnd > mailOffset + area.height) {
            mailOffset = activeEnd - area.height;
          }
          revealMail = false;
        }
        mailOffset = Math.max(0, Math.min(lines.length - area.height, mailOffset));
        const visible = lines.slice(mailOffset, mailOffset + area.height);
        visibleMailRows = visible.map((line) => line?.index);
        const hovered =
          pointer && contains(area, pointer)
            ? (lines[mailOffset + pointer.y - area.y] ?? lines[mailOffset + pointer.y - area.y - 1])
                ?.index
            : undefined;
        const pointingAtAction = pointer && actionsArea && contains(actionsArea, pointer);
        visible.forEach((line, row) => {
          if (!line) {
            return;
          }
          const y = area.y + row;
          const selected =
            hovered !== undefined
              ? hovered === line.index
              : !pointingAtAction && panel === "mail" && line.index === mailIndex;
          const tone = mail[line.index]?.tone;
          const foreground = selected
            ? "techBg"
            : line.metadata
              ? tone === "psi"
                ? "psiDim"
                : "techDim"
              : (tone ?? "tech");
          const background = selected ? "tech" : "techBg";
          if (selected) {
            put(area.x, y, " ".repeat(area.width), foreground, area.width, background);
          }
          put(area.x + 1, y, line.value, foreground, leftWidth, background);
        });
        mailScroll = drawScrollbar(
          term,
          { x: left, y: area.y },
          area.height,
          lines.length,
          mailOffset,
          "tech",
          "techDim",
          "techBg",
        );
      }
      actions.slice(actionStart, actionStart + actionRows).forEach((entry, row) => {
        const index = actionStart + row;
        const y = actionsY + row;
        const pointed =
          pointer && actionsArea && contains(actionsArea, pointer)
            ? actionStart + pointer.y - actionsArea.y
            : undefined;
        const pointingAtMail = pointer && mailArea && contains(mailArea, pointer);
        const selected =
          pointed !== undefined && actions[pointed]
            ? pointed === index
            : !pointingAtMail && panel === "actions" && index === actionIndex;
        const action = entry;
        const name = text.t(entry.nameKey);
        const progress = terminalActionState(id, action, context);
        const door = terminalDoor(action, context)?.[1];
        const label = action?.doorSwitch
          ? text.t(
              door
                ? door.open
                  ? "ui.terminal.doorOpen"
                  : "ui.terminal.doorClosed"
                : "ui.terminal.missingDoor",
            )
          : progress === "ready"
            ? ""
            : text.t("ui.terminal.restricted");
        const fg = selected ? "techBg" : progress === "ready" ? "tech" : "techDim";
        const bg = selected ? "tech" : "techBg";
        if (selected) {
          put(2, y, " ".repeat(leftWidth), fg, leftWidth, bg);
        }
        put(
          2,
          y,
          `${selected ? "› " : "  "}${name}`,
          fg,
          leftWidth - (label ? label.length + 1 : 0),
          bg,
        );
        if (label) {
          printRight(
            term,
            left - 2,
            y,
            label,
            action?.doorSwitch ? (door?.open ? "techDim" : "terminalError") : fg,
            action?.doorSwitch ? "techBg" : bg,
          );
        }
      });

      if (!watching) {
        runStatic(false);
      }
      if (terminal.surveillance && watching && display) {
        const { location, core } = game.state;
        const camera = cameras[mailIndex];
        const source = camera && location.entities[camera.id];
        const feed = source && surveillanceVision(content, location, source, core.time);
        if (feed) {
          const area = { x: left + 2, y: 1, width: cols - left - 3, height: footer - 1 };
          const origin = {
            x: feed.origin.x - Math.floor(area.width / 2),
            y: feed.origin.y - Math.floor(area.height / 2),
          };
          cameraFrame = { area, origin, feed };
          runStatic(true);
          drawCameraPicture(term, area, staticClock, (screen) =>
            display.draw(screen, area, origin, feed),
          );
          const cursor = recognizing ? (recognized ?? feed.origin) : undefined;
          if (cursor) {
            const cell = {
              x: area.x + cursor.x - origin.x,
              y: area.y + cursor.y - origin.y,
            };
            if (contains(area, cell)) {
              term.tint({ ...cell, width: 1, height: 1 }, [
                { color: "tech", opacity: 0.4, backgroundOnly: true },
              ]);
            }
          }
        }
      }
      const reading = mail[mailIndex];
      if (reading) {
        const right = left + 2;
        const width = cols - right - 2;
        const date = formatGameDate(0, reading.date);
        const tone = reading.tone ?? "tech";
        put(
          right,
          1,
          text.t("ui.terminal.date", {
            ...date,
            year: String(date.year),
            month: `ui.calendar.month.${date.month}`,
          }),
          "techDim",
          width,
        );
        const from = text.t("ui.terminal.from").toUpperCase() + ": ";
        const subject = text.t("ui.terminal.subject").toUpperCase() + ": ";
        const senders = wrapText(correspondent(reading).name, width - from.length).slice(
          0,
          footer - 6,
        );
        const subjects = wrapText(text.t(reading.subjectKey), width - subject.length).slice(
          0,
          footer - 5 - senders.length,
        );
        const subjectY = 2 + senders.length;
        const divider = subjectY + subjects.length;
        bodyArea = { x: right, y: divider + 1, width, height: footer - divider - 2 };
        bodyPage = Math.max(1, bodyArea.height - 1);
        put(right, 2, from, "techDim", width);
        senders.forEach((line, row) =>
          put(right + from.length, 2 + row, line, "hero", width - from.length),
        );
        put(right, subjectY, subject, "techDim", width);
        subjects.forEach((line, row) =>
          put(right + subject.length, subjectY + row, line, "hero", width - subject.length),
        );
        const caption = panel === "body" ? ` ${text.t("ui.terminal.reading")} ` : "";
        put(right, divider, caption.padEnd(width, "─"), panel === "body" ? "tech" : "techDim");
        const named = correspondent(reading);
        let lines = wrapText(
          scriptText(text, content, game.state, {
            ...reading,
            params: { ...reading.params, ...named.params },
          }),
          width - 1,
        );
        if (reading.id === current.journal?.id) {
          lines = [];
          let day = "";
          for (const entry of current.journal.entries) {
            const { day: number, month, year, time } = formatGameDate(0, entry.date);
            const heading = text.t("incident.journal.day", {
              day: number,
              month: `ui.calendar.month.${month}`,
              year: String(year),
            });
            if (day !== heading) {
              lines.push(heading, "");
              day = heading;
            }
            const message = scriptText(text, content, game.state, {
              ...entry,
              textKey: entry.textKey.replace("incident.phase.", "incident.journal."),
            });
            lines.push(...wrapText(`${time}  ${message}`, width - 1));
          }
        }
        if (reading.quote) {
          lines.push(
            "",
            text.t("incident.quote"),
            ...wrapText(scriptText(text, content, game.state, reading.quote), width - 3).map(
              (line) => `› ${line}`,
            ),
          );
        }
        bodyMax = Math.max(0, lines.length - bodyArea.height);
        scrollBody(0);
        lines
          .slice(bodyOffset, bodyOffset + bodyArea.height)
          .forEach((line, row) => put(right, divider + 1 + row, line, tone, width - 1));
        scrollClick = drawScrollbar(
          term,
          { x: right + width - 1, y: divider + 1 },
          bodyArea.height,
          lines.length,
          bodyOffset,
          panel === "body" ? "hero" : tone,
          "techDim",
          "techBg",
        );
      }
    },
  };
}
