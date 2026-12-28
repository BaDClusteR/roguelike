import type { QuestSource } from "../quests/types";
import type { Condition, Effect } from "../script/types";
import { isScriptKey } from "../script/types";
import { parseCondition, parseValue, qualified } from "./expression";
import { allSteps, DIALOG_END } from "./steps";
import type {
  DialogChoice,
  DialogId,
  DialogLine,
  DialogParam,
  DialogSpeech,
  DialogStep,
  DialogTemplate,
} from "./types";

interface SourceLine {
  readonly number: number;
  readonly indent: number;
  readonly text: string;
}

export interface ParsedDialog {
  readonly dialog: DialogTemplate;
  /** The words by their message keys. */
  readonly texts: Readonly<Record<string, string>>;
  /** Where each step is written, to point at mistakes that only the content can reveal. */
  readonly sources: readonly { readonly at: string; readonly step: DialogStep }[];
}

const NODE = /^[A-Za-z][\w-]*$/u;
const COMMAND = /^(else if|[a-z][A-Za-z]*):(?:\s+(.*))?$/u;

type Fail = (message: string) => never;
// A command turns its arguments into one step of the place.
type Command = (words: readonly string[], fail: Fail) => DialogStep;

const act = (effect: Effect): DialogStep => ({ type: "do", effect });
const bare =
  (effect: Effect): Command =>
  (words, fail) =>
    words.length ? fail("nothing is expected after this command") : act(effect);

function whole(word: string | undefined, fail: Fail, minimum = -Infinity): number {
  const value = Number(word);
  return word !== undefined && /^[+-]?\d+$/u.test(word) && value >= minimum
    ? value
    : fail(word === undefined ? "a number is missing" : `"${word}" is not a suitable number`);
}

const itemCommand =
  (type: "giveItem" | "takeItem"): Command =>
  ([item, count, extra], fail) => {
    if (!item || extra) {
      return fail("expected an item and, if needed, how many: item.medkit 2");
    }
    return act({
      type,
      item: qualified("item", item),
      ...(count === undefined ? {} : { count: whole(count, fail, 1) }),
    });
  };

/** With a second word it closes one note of the quest and not the whole of it. */
const closeCommand =
  (status: "done" | "failed"): Command =>
  ([name, note, extra], fail) => {
    if (!name || extra) {
      return fail("expected a quest and, if needed, one of its notes: delivery road");
    }
    const quest = qualified("quest", name);
    return act(
      note
        ? { type: "markEntry", quest, textKey: `${quest}.${note}`, mark: status }
        : { type: "finishQuest", quest, status },
    );
  };

const commands: Readonly<Record<string, Command>> = {
  give: itemCommand("giveItem"),
  take: itemCommand("takeItem"),
  xp: ([amount], fail) => act({ type: "giveXp", amount: whole(amount, fail, 1) }),
  set(words, fail) {
    const [name, sign, value, extra] = words;
    const key = name?.startsWith("global.") && name.slice("global.".length);
    if (!key || !isScriptKey(key) || extra || (sign && (sign !== "=" || value === undefined))) {
      return fail("expected global.name or global.name = value");
    }
    return act({ type: "setFlag", key, value: value === undefined ? true : parseValue(value) });
  },
  start: ([quest, extra], fail) =>
    !quest || extra
      ? fail("expected one quest")
      : act({ type: "startQuest", quest: qualified("quest", quest) }),
  finish: closeCommand("done"),
  fail: closeCommand("failed"),
  stage: ([quest, stage, extra], fail) =>
    !quest || !stage || extra
      ? fail("expected a quest and its stage: delivery road")
      : act({ type: "setQuestStage", quest: qualified("quest", quest), stage }),
  learn: ([person, fact, extra], fail) =>
    !person || !fact || extra
      ? fail("expected a person and one of their facts: medic hands")
      : act({ type: "learnFact", person: qualified("person", person), fact }),
  reveal: ([site, extra], fail) =>
    !site || extra
      ? fail("expected one site")
      : act({ type: "revealSite", site: qualified("site", site) }),
  search: ([found, empty, extra], fail) =>
    !found || !empty || extra
      ? fail("expected two places: where to go when something is found and when not")
      : act({ type: "searchSurrendered", found, empty }),
  goto: ([node, extra], fail) =>
    !node || extra ? fail("expected one place") : { type: "goto", node },
  wait: (words, fail) =>
    words.length ? fail("nothing is expected after this command") : { type: "wait" },
  trade: bare({ type: "openTrade" }),
  exchange: bare({ type: "openTransfer" }),
  join: bare({ type: "joinParty" }),
  leave: bare({ type: "leaveParty" }),
  aside: bare({ type: "stepAside" }),
  hangup: bare({ type: "hangUp" }),
};
const SPEECH = { action: "action", note: "note" } as const;
const KNOWN = [
  ...Object.keys(commands),
  ...Object.keys(SPEECH),
  "write",
  "giver",
  "place",
  "about",
  "reputation",
  "entry",
  "if",
  "else if",
  "else",
  "random",
];

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const change = row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(change, row[j]! + 1, next[j - 1]! + 1));
    }
    row = next;
  }
  return row[b.length]!;
}

/** Square brackets hold what is done and not said. They do not nest; "\\[" is just a bracket. */
function checkBrackets(words: string, fail: Fail): void {
  let open = false;
  for (const [bracket] of words.matchAll(/\\[[\]]|\[\s*\]|[[\]]/gu)) {
    if (bracket.startsWith("\\")) {
      continue;
    }
    if (bracket.length > 1) {
      fail("the brackets [ ] are empty");
    }
    if (open === (bracket === "[")) {
      fail(open ? 'an action in brackets is not closed before the next "["' : '"]" without "["');
    }
    open = !open;
  }
  if (open) {
    fail('"[" is not closed; write \\[ for an ordinary bracket');
  }
}

/** Moves names like {item.medkit:acc} out of the words into parameters. */
function phrase(textKey: string, words: string, fail: Fail): { line: DialogLine; text: string } {
  checkBrackets(words, fail);
  const params: Record<string, DialogParam> = {};
  const text = words.replace(/\{([^{}]*)\}/gu, (_, inside: string) => {
    const [name = "", format] = inside.split(/:(.*)/su);
    const key = `p${Object.keys(params).length + 1}`;
    const dot = name.indexOf(".");
    const kind = name.slice(0, dot);
    if (name === "hero") {
      params[key] = { kind: "hero" };
    } else if (kind === "item") {
      params[key] = { kind, id: qualified(kind, name) };
      return `{${key}${format ? `:${format}` : ""}}`;
    } else if (kind === "location") {
      params[key] = { kind, id: name };
    } else if (kind === "code") {
      params[key] = { kind, key: name.slice(dot + 1) };
      return `{${key}}`;
    } else {
      fail(`unknown name {${inside}}; use {hero}, {item.…}, {location.…} or {code.…}`);
    }
    return `{${key}:key}`;
  });
  return {
    text,
    line: { textKey, ...(Object.keys(params).length ? { params } : {}) },
  };
}

/** Reads a conversation written as text. The guide for authors lives next to the characters. */
export function parseDialog(id: DialogId, source: string, file: string): ParsedDialog {
  const texts: Record<string, string> = {};
  const nodes: Record<string, readonly DialogStep[]> = {};
  const sources: { readonly at: string; readonly step: DialogStep }[] = [];
  const mentions: { readonly node: string; readonly number: number }[] = [];
  const lines = source.split(/\r?\n/u).flatMap((row, index): SourceLine[] => {
    const text = row.trim();
    const indent = row.length - row.trimStart().length;
    const number = index + 1;
    if (row.slice(0, indent).includes("\t")) {
      failAt(number)("indent with spaces, not tabs");
    }
    return text && !text.startsWith("#") ? [{ number, indent, text }] : [];
  });
  let at = 0;
  let node = "";
  let spoken = 0;
  let offered = new Map<string, number>();

  function failAt(number: number): Fail {
    return (message) => {
      throw new Error(`${file}:${number}: ${message}`);
    };
  }

  function say(words: string, as: DialogSpeech["as"], fail: Fail): DialogStep {
    spoken += 1;
    const line = `${node}.${spoken}`;
    const key = `${id}.${line}`;
    const { line: entry, text } = phrase(key, words, fail);
    texts[key] = text;
    return { type: "line", id: line, as, ...entry };
  }

  /**
   * The line under the name of a quest: who gave it, where, or the Courier's own words. They are
   * written like a note, taken by a full message key or, with a dash, forgotten.
   */
  function describe(part: keyof QuestSource, rest: string | undefined, fail: Fail): DialogStep {
    const [, name, note, words] = /^(\S+)\s+(\S+)(?:\s+(.*))?$/u.exec(rest ?? "") ?? [];
    const whole = !!note?.includes(".") && isScriptKey(note);
    if (
      !name ||
      !note ||
      ((whole || note === "-") && words) ||
      !(whole || note === "-" || NODE.test(note))
    ) {
      return fail(
        "expected a quest, a name for the words and the words: petrov name пока только имя",
      );
    }
    const quest = qualified("quest", name);
    const key = note === "-" ? null : whole ? note : `${quest}.${note}`;
    if (words && key) {
      noteWords(key, note, words, fail);
    }
    return act({ type: "setQuestSource", quest, source: { [part]: key } });
  }

  /** A change of the attitude and, if anybody will remember why, a name for the reason and it. */
  function regard(rest: string | undefined, fail: Fail): DialogStep {
    const [, name, delta, note, words] =
      /^(\S+)\s+(\S+)(?:\s+(\S+)\s+(.+))?$/u.exec(rest ?? "") ?? [];
    if (!name || !delta || (note && !NODE.test(note))) {
      return fail(
        "expected a faction, a change and, if needed, a name for the reason and its words: settlers +10 parcel свёрток дошёл",
      );
    }
    const faction = qualified("faction", name);
    const reasonKey = note && `${faction}.${note}`;
    if (reasonKey && words) {
      noteWords(reasonKey, note, words, fail);
    }
    return act({
      type: "changeReputation",
      faction,
      delta: whole(delta, fail),
      ...(reasonKey && { reasonKey }),
    });
  }

  function noteWords(key: string, note: string, words: string, fail: Fail): void {
    if (/[{}]/u.test(words)) {
      fail("names in braces do not work in the journal");
    }
    if (Object.hasOwn(texts, key)) {
      fail(`the note "${note}" already has words`);
    }
    texts[key] = words;
  }

  /** A note in the Courier's journal. Its words may stand in the quest itself. */
  function write(rest: string | undefined, fail: Fail): DialogStep {
    const [, name, note, words] = /^(\S+)\s+(\S+)(?:\s+(.*))?$/u.exec(rest ?? "") ?? [];
    if (!name || !note || !NODE.test(note)) {
      return fail(
        "expected a quest, a name for the note and its words: delivery ferry Иду дальше.",
      );
    }
    const quest = qualified("quest", name);
    const textKey = `${quest}.${note}`;
    if (words) {
      noteWords(textKey, note, words, fail);
    }
    return act({ type: "journalEntry", quest, textKey });
  }

  function choice(row: SourceLine, guard: readonly Condition[], fail: Fail): DialogStep {
    const [, target = "", words = ""] = /^\*\s*(\S*)\s*(.*)$/u.exec(row.text) ?? [];
    if (!NODE.test(target) || !words) {
      fail("expected a place and the words of the reply: * startMission Есть поручение?");
    }
    const repeat = (offered.get(target) ?? 0) + 1;
    offered.set(target, repeat);
    const choiceId = repeat === 1 ? target : `${target}.${repeat}`;
    const key = `${id}.${node}.to.${choiceId}`;
    const { line, text } = phrase(key, words, fail);
    texts[key] = text;
    mentions.push({ node: target, number: row.number });
    return {
      type: "choice",
      id: choiceId,
      ...line,
      ...(guard.length ? { if: guard.length === 1 ? guard[0]! : { type: "all", of: guard } } : {}),
      ...(target === DIALOG_END ? { leads: "away" } : { next: target }),
    };
  }

  // The nested rows after `if:`, `else:` and `random:`.
  function inner(owner: SourceLine, guard: readonly Condition[]): DialogStep[] {
    const first = lines[at];
    if (!first || first.indent <= owner.indent || first.text.startsWith(":")) {
      return failAt(owner.number)("the next line has to be indented: it belongs to this command");
    }
    return block(first.indent, guard);
  }

  function conditional(
    owner: SourceLine,
    source: string | undefined,
    guard: readonly Condition[],
  ): DialogStep {
    const fail = failAt(owner.number);
    const condition = parseCondition(source || fail("the condition is missing"), fail);
    const then = inner(owner, [...guard, condition]);
    const row = lines[at];
    const match = row && row.indent === owner.indent ? COMMAND.exec(row.text) : undefined;
    if (!row || (match?.[1] !== "else" && match?.[1] !== "else if")) {
      return { type: "if", if: condition, then };
    }
    at += 1;
    if (match[1] === "else" && match[2]) {
      failAt(row.number)('nothing is expected after "else:"; maybe "else if:"?');
    }
    const otherwise =
      match[1] === "else" ? inner(row, guard) : [otherCondition(row, match[2], guard)];
    return { type: "if", if: condition, then, else: otherwise };
  }

  function otherCondition(...args: Parameters<typeof conditional>): DialogStep {
    const step = conditional(...args);
    sources.push({ at: `${file}:${args[0].number}`, step });
    return step;
  }

  function block(indent: number, guard: readonly Condition[]): DialogStep[] {
    const steps: DialogStep[] = [];
    const add = (row: SourceLine, step: DialogStep) => {
      steps.push(step);
      sources.push({ at: `${file}:${row.number}`, step });
    };
    for (let row = lines[at]; row && !row.text.startsWith(":"); row = lines[at]) {
      if (row.indent < indent) {
        break;
      }
      const fail = failAt(row.number);
      if (row.indent > indent) {
        fail("this line is indented more than the previous one for no reason");
      }
      at += 1;
      const match = COMMAND.exec(row.text);
      const name = match?.[1];
      const rest = match?.[2];
      if (row.text.startsWith("*")) {
        add(row, choice(row, guard, fail));
      } else if (!name) {
        if (KNOWN.includes(row.text.split(" ")[0]!)) {
          fail(`a command needs a colon: ${row.text.split(" ")[0]}:`);
        }
        add(row, say(row.text.replace(/^\\(?![[\]])/u, ""), "speech", fail));
      } else if (name === "action" || name === "note") {
        add(row, say(rest || fail("the words are missing"), SPEECH[name], fail));
      } else if (name === "entry") {
        if (rest || guard.length || indent) {
          fail('"entry:" stands alone at the top of a place');
        }
        entries.add(node);
      } else if (name === "write") {
        add(row, write(rest, fail));
      } else if (name === "reputation") {
        add(row, regard(rest, fail));
      } else if (name === "giver" || name === "place" || name === "about") {
        add(row, describe(name === "about" ? "words" : name, rest, fail));
      } else if (name === "if") {
        add(row, conditional(row, rest, guard));
      } else if (name === "else" || name === "else if") {
        fail(`"${name}:" has no "if:" above it with the same indent`);
      } else if (name === "random") {
        add(row, { type: "random", of: inner(row, guard) });
      } else if (Object.hasOwn(commands, name)) {
        const step = commands[name]!(rest?.split(/\s+/u) ?? [], fail);
        add(row, step);
        if (step.type === "goto") {
          mentions.push({ node: step.node, number: row.number });
        } else if (step.type === "do" && step.effect.type === "searchSurrendered") {
          mentions.push(
            { node: step.effect.found, number: row.number },
            { node: step.effect.empty, number: row.number },
          );
        }
      } else {
        const close = KNOWN.filter((known) => distance(known, name) <= 2).sort(
          (a, b) => distance(a, name) - distance(b, name),
        )[0];
        fail(
          `unknown command "${name}:"` +
            (close ? `; did you mean "${close}:"?` : "; start a spoken line with \\ to keep it"),
        );
      }
    }
    return steps;
  }

  let start: string | undefined;
  const entries = new Set<string>();
  while (at < lines.length) {
    const row = lines[at]!;
    const fail = failAt(row.number);
    if (!row.text.startsWith(":") || row.indent) {
      fail("expected a place: a colon and its name at the start of the line, for example :hello");
    }
    node = row.text.slice(1).trim();
    if (!NODE.test(node) || node === DIALOG_END || Object.hasOwn(nodes, node)) {
      fail(
        node === DIALOG_END
          ? `"${DIALOG_END}" already means the end of the conversation`
          : Object.hasOwn(nodes, node)
            ? `the place "${node}" is described twice`
            : `"${node}" is not a suitable name; use latin letters, digits and _`,
      );
    }
    at += 1;
    spoken = 0;
    offered = new Map();
    nodes[node] = block(lines[at]?.indent ?? 0, []);
    start ??= node;
  }
  if (!start) {
    return failAt(1)("the conversation is empty");
  }
  for (const { node, number } of mentions) {
    if (node !== DIALOG_END && !Object.hasOwn(nodes, node)) {
      failAt(number)(`there is no place "${node}"`);
    }
  }
  return {
    dialog: {
      start,
      ...(entries.size > 0 && { entries: [...entries] }),
      nodes: Object.fromEntries(
        Object.entries(nodes).map(([name, steps]) => [name, marked(steps, nodes)]),
      ),
    },
    texts,
    sources,
  };
}

/** Notes next to each reply what waits behind it: trade, exchange or the end of the talk. */
function marked(
  steps: readonly DialogStep[],
  nodes: Readonly<Record<string, readonly DialogStep[]>>,
): readonly DialogStep[] {
  return steps.map((step) => {
    if (step.type === "if") {
      return {
        ...step,
        then: marked(step.then, nodes),
        ...(step.else ? { else: marked(step.else, nodes) } : {}),
      };
    }
    if (step.type === "random") {
      return { ...step, of: marked(step.of, nodes) };
    }
    const leads = step.type === "choice" && step.next ? outcome(nodes[step.next]!) : undefined;
    return leads ? { ...step, leads } : step;
  });
}

function outcome(steps: readonly DialogStep[]): DialogChoice["leads"] {
  let leads: DialogChoice["leads"] = "away";
  for (const step of allSteps(steps)) {
    if (step.type === "do" && step.effect.type === "openTrade") {
      return "trade";
    }
    if (step.type === "do" && step.effect.type === "openTransfer") {
      return "transfer";
    }
    if (
      step.type === "line" ||
      step.type === "choice" ||
      step.type === "goto" ||
      step.type === "wait" ||
      (step.type === "do" && step.effect.type === "searchSurrendered")
    ) {
      leads = undefined;
    }
  }
  return leads;
}
