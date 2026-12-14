import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { pdaDevice, staffPatronymic, traceStaff } from "../../sim/world/traces";
import type { StaffRef, TraceDocument, TraceDocumentTemplate } from "../../sim/world/traces";
import { formatGameDate } from "../game-time";
import { scriptText } from "../script-text";
import type { ColorId, Terminal } from "../terminal";
import { fill, frame } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { drawTerminalKeys } from "../widgets/terminal-keys";
import { print, printRight, wrapText } from "../widgets/text";

const LONG_PAUSE_MINUTES = 30;
type Contact = StaffRef | string;
type Row = (y: number) => void;

// Saves predating device metadata used the shift ID or the sender's round-robin index.
function legacyOwner(document: TraceDocument) {
  const { id, dispatches } = document;
  if (id.startsWith("raid.")) {
    return dispatches?.[Number(id.split(".").at(-1))]?.senderKey;
  }
  const param = document.params?.["staff"];
  if (param?.kind === "staff") {
    return param.staff;
  }
  return dispatches
    ?.flatMap(({ sender, recipient }) => [sender, recipient])
    .find((ref) => ref && id === `incident.pda.${ref.id}`);
}

export function createPdaView(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  document: TraceDocument,
  template: TraceDocumentTemplate,
) {
  const { state } = game;
  const { owner, charge } =
    document.device ?? pdaDevice(state.core.meta.worldSeed, document.id, legacyOwner(document));
  const contacts = new Map<string, string>();
  function contact(who: Contact): string {
    const key = typeof who === "string" ? who : `${who.facility}:${who.id}`;
    if (!contacts.has(key)) {
      if (typeof who === "string") {
        contacts.set(key, text.t(who));
      } else {
        const plan = state.core.world?.facilities?.[who.facility]?.traces;
        const person = traceStaff(content, who, plan)?.person;
        const patronymic = person && plan && staffPatronymic(content, person, plan);
        contacts.set(
          key,
          person
            ? text.t("ui.pda.initials", {
                surname: text.t(person.surname),
                first: text.t(person.name).slice(0, 1),
                middle: patronymic ? `${text.t(patronymic).slice(0, 1)}.` : "",
              })
            : "—",
        );
      }
    }
    return key;
  }
  const self = owner && contact(owner);
  const messages = document.dispatches?.map((dispatch) => {
    const sender = contact(dispatch.sender ?? dispatch.senderKey);
    if (dispatch.recipient) {
      contact(dispatch.recipient);
    }
    const { day, month, year, time } = formatGameDate(0, dispatch.date);
    return {
      date: text.t("ui.pda.date", { day, month: `ui.calendar.month.${month}`, year: String(year) }),
      minute: dispatch.date.hour * 60 + dispatch.date.minute,
      time,
      sender: contacts.get(sender)!,
      outgoing: sender === self,
      quote: dispatch.quote && scriptText(text, content, state, dispatch.quote),
      body: scriptText(text, content, state, dispatch),
    };
  });
  const chat = !!self && !!messages?.length;
  const group = contacts.size > 2;
  const peer = Array.from(contacts.keys()).find((key) => key !== self);
  const title = self
    ? text.t("ui.pda.owner", { name: contacts.get(self)! })
    : text.t("ui.pda.title");
  const heading = chat
    ? text.t(group ? "ui.pda.group" : "ui.pda.private")
    : text.t(template.title).toUpperCase();
  const subtitle = group
    ? text.t("ui.pda.count", { count: contacts.size })
    : peer && contacts.get(peer);
  const pages = messages
    ? []
    : template.pages.map((textKey) =>
        scriptText(text, content, state, { textKey, params: document.params }),
      );

  return (term: Terminal, requested: number) => {
    const { cols, rows } = term;
    const rect = { x: 0, y: 0, width: cols, height: rows };
    const footer = rows - 3;
    const page = footer - 3;
    const bg = "techBg";
    fill(term, rect, bg);
    frame(term, rect, "techDim", bg);
    const status = ` · ${text.t("ui.pda.charge", { charge })} `;
    const offline = ` ${text.t("ui.pda.offline")}`;
    const statusX = cols - 2 - status.length;
    const offlineX = statusX - offline.length;
    print(term, 2, 0, ` ${title} `, "tech", bg, (offlineX > 15 ? offlineX : cols - 2) - 2);
    if (offlineX > 15) {
      print(term, offlineX, 0, offline, "terminalError", bg);
      printRight(term, cols - 3, 0, status, "techMuted", bg);
    }
    print(term, 2, 1, heading, "tech", bg, cols - 4);
    if (chat && subtitle) {
      print(
        term,
        2 + heading.length,
        1,
        ` · ${subtitle}`,
        "techMuted",
        bg,
        cols - heading.length - 4,
      );
    }
    for (const y of [2, footer]) {
      print(term, 1, y, "─".repeat(cols - 2), "techDim", bg);
    }

    const lines: Row[] = [];
    const blank = () => undefined;
    const right = cols - 3;
    const line =
      (x: number, value: string, color: ColorId): Row =>
      (y) =>
        print(term, x, y, value, color, bg, right - x);
    const senderX = 9;
    const nameWidth = Math.max(7, ...Array.from(contacts.values(), (name) => name.length));
    const stacked = cols < nameWidth + 38;
    const bodyX = stacked ? 2 : senderX + nameWidth + 2;
    if (chat) {
      const noiseX = Math.max(14, bodyX);
      lines.push((y) => {
        print(term, 2, y, "··:··", "techMuted", bg);
        print(term, senderX, y, "████", "techDim", bg);
        print(
          term,
          noiseX,
          y,
          "▓█▓▒ ▒▓██ ░██▓▓██ ▒▓▓█ ██ ░█▓▒ ▓██▓ ▒▓█",
          "techDim",
          bg,
          right - noiseX,
        );
      });
      const damaged = text.t("ui.pda.damaged");
      const x = Math.max(2, Math.min(bodyX, right - damaged.length));
      for (const part of wrapText(damaged, right - x)) {
        lines.push(line(x, part, "techMuted"));
      }
    }
    for (const [index, message] of (messages ?? []).entries()) {
      const previous = messages?.[index - 1];
      const newDay = previous?.date !== message.date;
      if (previous) {
        lines.push(blank);
        if (newDay || message.minute - previous.minute >= LONG_PAUSE_MINUTES) {
          lines.push(blank);
        }
      }
      if (newDay) {
        const side = "─".repeat(
          Math.max(0, Math.min(12, Math.floor((cols - message.date.length - 8) / 2))),
        );
        const label = `${side} ${message.date} ${side}`;
        lines.push(line(Math.max(2, Math.floor((cols - label.length) / 2)), label, "techMuted"));
      }
      const parts: Row[] = [];
      if (message.quote) {
        for (const part of wrapText(message.quote, right - bodyX - 2)) {
          parts.push(line(bodyX, `› ${part}`, "techMuted"));
        }
      }
      for (const part of wrapText(message.body, right - bodyX)) {
        parts.push(line(bodyX, part, "tech"));
      }
      const first = stacked ? undefined : parts.shift();
      lines.push(
        (y) => {
          line(2, message.time, "techMuted")(y);
          line(senderX, message.sender, message.outgoing ? "hero" : "tech")(y);
          first?.(y);
        },
        ...parts,
      );
    }
    for (const value of pages) {
      if (lines.length) {
        lines.push(blank);
      }
      for (const part of wrapText(value, right - 2)) {
        lines.push(line(2, part, "tech"));
      }
    }
    const limit = Math.max(0, lines.length - page);
    const offset = Math.min(requested, limit);
    lines.slice(offset, offset + page).forEach((draw, i) => draw(3 + i));
    const scrollBar = drawScrollbar(
      term,
      { x: cols - 2, y: 3 },
      page,
      lines.length,
      offset,
      "tech",
      "techDim",
      bg,
    );
    const [scroll, close] = drawTerminalKeys(term, footer + 1, [
      ["↑↓", text.t("ui.pda.scroll")],
      ["Esc", text.t("ui.pda.close")],
    ]);
    return { offset, page, limit, scrollBar, close, scroll };
  };
}
