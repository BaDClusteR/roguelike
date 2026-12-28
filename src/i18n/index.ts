const cases = ["nom", "gen", "dat", "acc", "ins", "prep"] as const;
export type GramCase = (typeof cases)[number];
export type Gender = "masculine" | "feminine" | "neuter";

export interface Noun {
  readonly kind: "noun";
  readonly forms: Readonly<Record<GramCase, string>>;
  readonly gender: Gender;
  readonly animate: boolean;
  /** «Few» is how two to four are said when the name has an adjective: «три дробовых патрона». */
  readonly plural?: { readonly nom: string; readonly gen: string; readonly few?: string };
}

export const PLAYER = { kind: "player" } as const;

type Param =
  | string
  | number
  | boolean
  | Noun
  | typeof PLAYER
  | { readonly kind: "nounKey"; readonly key: string }
  | {
      readonly kind: "nounList";
      readonly keys: readonly string[];
      readonly counts?: readonly number[];
    }
  /** Messages said one after another as members of one sentence. */
  | { readonly kind: "list"; readonly parts: readonly MessageRef[] };
interface MessageRef {
  readonly key: string;
  readonly params: Params;
}
type Params = Readonly<Record<string, Param>>;

export type Tone = "hostile" | "neutral" | "danger" | "item" | "psi" | "tech" | "warn" | "ok";

export interface TextPart {
  readonly text: string;
  readonly tone?: Tone;
}

type Pattern =
  | string
  | {
      readonly text: string;
      readonly tone?: Tone;
      readonly tones?: Readonly<Partial<Record<string, Tone>>>;
    };

export type Message =
  | Pattern
  | {
      readonly kind: "plural";
      readonly count: string;
      readonly forms: Readonly<Partial<Record<Intl.LDMLPluralRule, Pattern>>> & {
        readonly other: Pattern;
      };
    }
  | {
      readonly kind: "playerVariant";
      readonly actor: string;
      readonly target: string;
      readonly playerActor: Pattern;
      readonly playerTarget: Pattern;
      readonly other: Pattern;
    };

export type Catalog = Readonly<Record<string, Message>>;

export interface Lexicon {
  readonly nouns?: Readonly<Record<string, Noun>>;
  readonly countedNoun?: (noun: Noun, count: number, form: GramCase) => string | undefined;
  readonly verbs?: Readonly<Record<string, Readonly<Record<Gender | "plural", string>>>>;
}

export interface Translator {
  has(key: string): boolean;
  t(key: string, params?: Params): string;
  parts(key: string, params?: Params): readonly TextPart[];
}

const genderIndex: Readonly<Record<Gender, number>> = { masculine: 0, feminine: 1, neuter: 2 };

function isCase(format: string): format is GramCase {
  return cases.some((name) => name === format);
}

function isPlayer(value: Param | undefined): boolean {
  return typeof value === "object" && value.kind === "player";
}

export function createTranslator(
  locale: string,
  catalog: Catalog,
  { nouns = {}, verbs = {}, countedNoun }: Lexicon = {},
): Translator {
  const plurals = new Intl.PluralRules(locale);
  const numbers = new Intl.NumberFormat(locale);
  const lists = new Intl.ListFormat(locale);
  const messageAt = (key: string) => (Object.hasOwn(catalog, key) ? catalog[key] : undefined);
  const nounAt = (key: string) => (Object.hasOwn(nouns, key) ? nouns[key] : undefined);

  function asNoun(value: Param | undefined): Noun | undefined {
    if (typeof value === "object") {
      if (value.kind === "nounKey") {
        return nounAt(value.key);
      }
      if (value.kind === "noun") {
        return value;
      }
    }
  }

  function select(message: Message, params: Params): Pattern {
    if (typeof message === "string" || !("kind" in message)) {
      return message;
    }
    switch (message.kind) {
      case "plural": {
        const count = params[message.count];
        const form = typeof count === "number" ? plurals.select(count) : "other";
        return message.forms[form] ?? message.forms.other;
      }
      case "playerVariant": {
        if (isPlayer(params[message.actor])) {
          return message.playerActor;
        }
        if (isPlayer(params[message.target])) {
          return message.playerTarget;
        }
        return message.other;
      }
    }
  }

  function interpolate(token: string, name: string, format: string, params: Params): string {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    const noun = asNoun(value);
    if (noun) {
      if (format.startsWith("gender|")) {
        return format.slice(7).split("|")[genderIndex[noun.gender]] ?? token;
      }
      const nounCase = format || "nom";
      if (isCase(nounCase)) {
        return noun.forms[nounCase];
      }
    }
    if (typeof value === "object" && value.kind === "nounKey" && !noun) {
      return value.key;
    }
    if (typeof value === "string" && (format === "key" || format === "inside")) {
      const reference = messageAt(value);
      const words = typeof reference === "string" ? reference : nounAt(value)?.forms.nom;
      // Inside a sentence a name begins with a small letter.
      return format === "inside" && words
        ? words.charAt(0).toLocaleLowerCase(locale) + words.slice(1)
        : (words ?? value);
    }
    if (typeof value === "string" && format.startsWith("agree|")) {
      const subject = params[format.slice(6)];
      const form = isPlayer(subject) ? "plural" : asNoun(subject)?.gender;
      const verb = Object.hasOwn(verbs, value) ? verbs[value] : undefined;
      return form ? (verb?.[form] ?? value) : value;
    }
    if (
      !format &&
      (typeof value === "number" || typeof value === "boolean" || typeof value === "string")
    ) {
      return typeof value === "number" ? numbers.format(value) : String(value);
    }
    return token;
  }

  function parts(key: string, params: Params = {}): readonly TextPart[] {
    const message = messageAt(key);
    if (message === undefined) {
      return [{ text: nounAt(key)?.forms.nom ?? key }];
    }
    const pattern = select(message, params);
    const { text, tone, tones } = typeof pattern === "string" ? { text: pattern } : pattern;
    const segments: TextPart[] = [];
    function append(value: string, color = tone): void {
      segments.push(color ? { text: value, tone: color } : { text: value });
    }
    let offset = 0;
    for (const match of text.matchAll(/\{([\w]+)(?::([^{}]+))?\}/g)) {
      const { 0: token, 1: name = "", 2: format = "", index } = match;
      if (index > offset) {
        append(text.slice(offset, index));
      }
      const param = Object.hasOwn(params, name) ? params[name] : undefined;
      if (typeof param === "object" && param.kind === "list") {
        let member = 0;
        for (const part of lists.formatToParts(param.parts.map(({ key }) => key))) {
          const said = part.type === "element" ? param.parts[member++] : undefined;
          if (said) {
            segments.push(...parts(said.key, said.params));
          } else {
            append(part.value);
          }
        }
      } else if (typeof param === "object" && param.kind === "nounList") {
        const values = param.keys.map((key, index) => {
          const fallback = messageAt(key);
          const label =
            nounAt(key)?.forms[isCase(format) ? format : "nom"] ??
            (typeof fallback === "string" ? fallback : key);
          const count = param.counts?.[index] ?? 1;
          const noun = nounAt(key);
          const form = isCase(format) ? format : "nom";
          return (
            (noun && countedNoun?.(noun, count, form)) ||
            (count > 1 ? `${label} ×${numbers.format(count)}` : label)
          );
        });
        for (const part of lists.formatToParts(values)) {
          append(part.value, part.type === "element" ? tones?.[name] : tone);
        }
      } else {
        append(interpolate(token, name, format, params), tones?.[name]);
      }
      offset = index + token.length;
    }
    if (offset < text.length) {
      append(text.slice(offset));
    }
    return segments;
  }

  return {
    has: (key) => messageAt(key) !== undefined || nounAt(key) !== undefined,
    parts,
    t(key, params) {
      return parts(key, params)
        .map((part) => part.text)
        .join("");
    },
  };
}
