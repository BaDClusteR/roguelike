import type { Condition, FlagValue } from "../script/types";
import { isAttribute } from "../state/progression";
import { isWeatherKind } from "../world/weather";
import { dayPeriods } from "../world/schedule";

const TOKEN = /\s*(\(|\)|==|!=|>=|<=|>|<|!|[+-]?\d+(?![\w.])|[A-Za-z_][\w.-]*)/y;
const QUEST_STATUSES = ["unstarted", "active", "done", "failed"] as const;
const COMPARISONS = ["==", "!=", ">=", "<=", ">", "<"] as const;
type Comparison = (typeof COMPARISONS)[number];

export function parseValue(word: string): FlagValue {
  if (word === "true" || word === "false") {
    return word === "true";
  }
  return /^[+-]?\d+$/u.test(word) ? Number(word) : word;
}

/** Adds the namespace when the author left it out: `delivery` is `quest.delivery`. */
export function qualified<K extends string>(kind: K, name: string): `${K}.${string}` {
  return (name.startsWith(`${kind}.`) ? name : `${kind}.${name}`) as `${K}.${string}`;
}

function tokenize(source: string, fail: (message: string) => never): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (source.slice(TOKEN.lastIndex).trim()) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (!match) {
      fail(`cannot read the condition at "${source.slice(at).trim()}"; join checks with and / or`);
    }
    tokens.push(match[1]!);
  }
  return tokens;
}

/** Reads `!global.metGuide and (item.medkit >= 2 or reputation >= 10)`. */
export function parseCondition(source: string, fail: (message: string) => never): Condition {
  const tokens = tokenize(source, fail);
  let at = 0;
  const peek = () => tokens[at];

  function either(): Condition {
    const of = [both()];
    while (peek() === "or") {
      at += 1;
      of.push(both());
    }
    return of.length === 1 ? of[0]! : { type: "any", of };
  }

  function both(): Condition {
    const of = [single()];
    while (peek() === "and") {
      at += 1;
      of.push(single());
    }
    return of.length === 1 ? of[0]! : { type: "all", of };
  }

  function single(): Condition {
    const token = tokens[at];
    at += 1;
    if (token === "!" || token === "not") {
      return not(single());
    }
    if (token === "(") {
      const inner = either();
      if (peek() !== ")") {
        fail("a bracket is not closed");
      }
      at += 1;
      return inner;
    }
    if (!token || !/^[A-Za-z_]/u.test(token) || token === "and" || token === "or") {
      fail(token ? `unexpected "${token}"` : "the condition is not finished");
    }
    return check(token);
  }

  function comparison(): { sign: Comparison; value: string } | undefined {
    const sign = COMPARISONS.find((sign) => sign === peek());
    if (!sign) {
      return;
    }
    const value = tokens[at + 1];
    if (!value || !/^[\w+-]/u.test(value) || value === "and" || value === "or") {
      fail(`nothing to compare with after "${sign}"`);
    }
    at += 2;
    return { sign, value };
  }

  // Only `==` and `!=` make sense for names.
  function named(subject: string, check: (value: string) => Condition): Condition {
    const compared = comparison();
    if (compared?.sign !== "==" && compared?.sign !== "!=") {
      fail(`compare ${subject} with == or !=`);
    }
    const result = check(compared.value);
    return compared.sign === "==" ? result : not(result);
  }

  function counted(subject: string, atLeast: (value: number) => Condition): Condition {
    const compared = comparison();
    const value = Number(compared?.value);
    if (!compared || !Number.isSafeInteger(value)) {
      fail(`compare ${subject} with a whole number, for example ${subject} >= 5`);
    }
    switch (compared.sign) {
      case ">=":
        return atLeast(value);
      case ">":
        return atLeast(value + 1);
      case "<":
        return not(atLeast(value));
      case "<=":
        return not(atLeast(value + 1));
      case "==":
        return { type: "all", of: [atLeast(value), not(atLeast(value + 1))] };
      case "!=":
        return { type: "any", of: [not(atLeast(value)), atLeast(value + 1)] };
    }
  }

  function check(subject: string): Condition {
    const dot = subject.indexOf(".");
    const kind = dot < 0 ? subject : subject.slice(0, dot);
    const name = dot < 0 ? "" : subject.slice(dot + 1);
    if (kind === "global" && name) {
      const flag = (equals: FlagValue): Condition => ({ type: "flag", key: name, equals });
      return comparisonAhead() ? named(subject, (value) => flag(parseValue(value))) : flag(true);
    }
    if (kind === "item" && name) {
      const item = qualified("item", subject);
      return comparisonAhead()
        ? counted(subject, (count) => ({ type: "hasItem", item, count }))
        : { type: "hasItem", item };
    }
    if (kind === "quest" && name) {
      const quest = qualified("quest", subject);
      return named(subject, (value) => {
        const status = QUEST_STATUSES.find((status) => status === value);
        return status
          ? { type: "questStatus", quest, status }
          : { type: "questStage", quest, stage: value };
      });
    }
    if (kind === "reputation") {
      return counted(subject, (atLeast) => ({
        type: "reputation",
        ...(name ? { faction: qualified("faction", name) } : {}),
        atLeast,
      }));
    }
    if (subject === "psi") {
      return counted(subject, (atLeast) => ({ type: "psi", atLeast }));
    }
    if (isAttribute(subject)) {
      return counted(subject, (atLeast) => ({ type: "stat", stat: subject, atLeast }));
    }
    if (subject === "time") {
      return named(subject, (value) => {
        const period = dayPeriods.find((period) => period === value);
        return period
          ? { type: "timeOfDay", period }
          : fail(`unknown time "${value}"; use ${dayPeriods.join(", ")}`);
      });
    }
    if (subject === "weather") {
      return named(subject, (value) =>
        isWeatherKind(value)
          ? { type: "weather", kind: value }
          : fail(`unknown weather "${value}"`),
      );
    }
    return fail(
      `unknown name "${subject}" in a condition; variables start with global., for example global.${subject}`,
    );
  }

  const comparisonAhead = () => COMPARISONS.some((sign) => sign === peek());

  const result = either();
  if (at < tokens.length) {
    fail(`unexpected "${tokens[at]}"; join checks with and / or`);
  }
  return result;
}

function not(of: Condition): Condition {
  return of.type === "not" ? of.of : { type: "not", of };
}
