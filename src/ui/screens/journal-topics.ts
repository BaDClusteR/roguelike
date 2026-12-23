import { heads } from "../../content/looks/faces";
import type { Translator } from "../../i18n";
import type { LocationId, TemplateId } from "../../sim/core/ids";
import type { Game } from "../../sim/game";
import { questSource } from "../../sim/quests/progress";
import type { EntryMark, QuestId } from "../../sim/quests/types";
import { habitFlag } from "../../sim/rules/habits";
import type { ContentRegistry, Look, PersonId } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { facilityTemplate } from "../../sim/world/facility";
import { notedCodes } from "../found-codes";
import type { NotedCode } from "../found-codes";
import { gameDateLabel } from "../game-time";
import { faceTones } from "../portraits";
import type { ColorId } from "../terminal";

export type TopicSection = "quests" | "habits" | "people" | "findings" | "codes";

/** Something the Courier has written down. */
export interface Note {
  readonly words: string;
  readonly date?: string;
  /** A goal that is done or failed is crossed out. */
  readonly mark?: EntryMark | undefined;
  readonly ink?: ColorId;
  readonly bullet?: boolean;
}

/** A photo on a leaf of its own, held by a strip of tape. */
export interface Photo {
  readonly rows: readonly string[];
  readonly tones: Readonly<Record<string, string>>;
  /** A portrait stands on the lower edge of its leaf. */
  readonly portrait: boolean;
}

/** A line of the contents. What is written about it takes a spread of its own. */
export interface Topic {
  readonly id: string;
  readonly title: string;
  readonly under?: string;
  readonly group?: string;
  readonly mark?: EntryMark;
  readonly fresh?: boolean;
  readonly glyph?: string;
  /** What stands on the spread instead of the line of the contents. */
  readonly heading?: { readonly title: string; readonly under?: string };
  readonly figure?: { readonly label: string; readonly value: string };
  readonly photo?: Photo;
  /** The heading of the words beside a photo. */
  readonly lead?: string;
  readonly notes: readonly Note[];
  readonly codes?: readonly NotedCode[];
}

export interface TopicSource {
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  /** Quests with words the player has not seen yet. */
  readonly fresh: ReadonlySet<string>;
}

export function journalTopics(section: TopicSection, source: TopicSource): Topic[] {
  return builders[section](source);
}

const builders: Readonly<Record<TopicSection, (source: TopicSource) => Topic[]>> = {
  quests,
  habits,
  people,
  findings,
  codes,
};

function quests({ game, content, text, fresh }: TopicSource): Topic[] {
  const list: (Topic & { at: number })[] = [];
  for (const [key, quest] of Object.entries(game.state.core.quests ?? {})) {
    const id = key as QuestId;
    const template = content.quests?.[id];
    if (!quest || !template) {
      continue;
    }
    const { status } = quest;
    const { giver, place, words } = questSource(template, quest);
    const known = [giver, place].flatMap((key) => (key ? [text.t(key)] : []));
    const unknown = text.t(words ?? "ui.journal.lost");
    const title = text.t(template.nameKey);
    list.push({
      id,
      at: quest.startedAt,
      title,
      heading: { title, under: known.join(", ") || unknown },
      group: text.t(status === "active" ? "ui.journal.status.active" : "ui.journal.closed"),
      ...(status === "active" ? { under: known.join(" · ") || unknown } : { mark: status }),
      fresh: fresh.has(id),
      notes: quest.entries.map(({ textKey, at, mark }) => ({
        words: text.t(textKey),
        date: gameDateLabel(text, at, content.calendar),
        mark,
      })),
    });
  }
  const closed = ({ mark }: Topic) => (mark ? 1 : 0);
  return list.sort((a, b) => closed(a) - closed(b) || a.at - b.at);
}

function photoOf(look: Look | undefined, content: ContentRegistry): Photo | undefined {
  if (look?.face) {
    return { rows: heads[look.face.head], tones: faceTones(look.face), portrait: true };
  }
  const rows = look?.picture && content.looks?.pictures[look.picture];
  return rows ? { rows, tones: content.pictures?.tones ?? {}, portrait: false } : undefined;
}

function habits({ game, content, text }: TopicSource): Topic[] {
  const { flags, knownZones, statistics } = game.state.core;
  const ids = new Set([
    ...Object.keys(content.habits ?? {}),
    ...Object.keys(knownZones ?? {}),
  ] as TemplateId[]);
  return [...ids].flatMap((id): Topic[] => {
    const template = creatureTemplate(content, id);
    if (!template?.nameKey) {
      return [];
    }
    const notes: Note[] = Object.entries(content.habits?.[id] ?? {}).flatMap(([behavior, key]) =>
      flags?.[habitFlag(id, behavior)] ? [{ words: text.t(key), bullet: true }] : [],
    );
    const body = template.body && content.bodies?.[template.body];
    for (const zone of knownZones?.[id] ?? []) {
      const part = body?.find(({ id }) => id === zone);
      if (part?.weakness === "weak") {
        const words = text.t("ui.journal.weakPoint", { zone: part.nameKey });
        notes.push({ words, bullet: true, ink: "bookRed" });
      }
    }
    const killed = statistics.kills[id] ?? 0;
    const photo = photoOf(content.looks?.creatures[id], content);
    return notes.length
      ? [
          {
            id,
            title: text.t(template.nameKey),
            ...(template.glyph && { glyph: template.glyph.ch }),
            ...(killed && {
              figure: { label: text.t("ui.journal.killed"), value: String(killed) },
            }),
            ...(photo && { photo }),
            lead: text.t("ui.journal.noticed"),
            notes,
          },
        ]
      : [];
  });
}

/** People the Courier knows something about, by the places where they live. */
function people({ game, content, text }: TopicSource): Topic[] {
  const list = Object.entries(game.state.core.people ?? {}).flatMap(
    ([id, facts]): (Topic & { group: string })[] => {
      const person = content.people?.[id as PersonId];
      if (!person || !facts.length) {
        return [];
      }
      const title = text.t(person.nameKey);
      const under = text.t(person.jobKey);
      const photo = photoOf(person.face && { face: person.face, lines: [] }, content);
      return [
        {
          id,
          title,
          under,
          heading: { title, under },
          group: text.t(person.placeKey),
          ...(photo && { photo }),
          lead: text.t("ui.journal.known"),
          notes: facts.flatMap((fact): Note[] => {
            const entry = person.facts[fact];
            return entry
              ? [
                  {
                    words: text.t(entry.textKey),
                    bullet: true,
                    ...(entry.psi && { ink: "bookPsi" as const }),
                  },
                ]
              : [];
          }),
        },
      ];
    },
  );
  return list.sort((a, b) => a.group.localeCompare(b.group));
}

function findings({ game, content, text }: TopicSource): Topic[] {
  return Object.entries(game.state.core.findings ?? {}).flatMap(([id, progress]): Topic[] => {
    const story = content.traces?.stories[id];
    if (!story) {
      return [];
    }
    return [
      {
        id,
        title: text.t(story.name),
        notes: progress.entries.flatMap(({ fragment, at }): Note[] => {
          const entry = story.fragments.find(({ id }) => id === fragment);
          return entry
            ? [{ words: text.t(entry.entry), date: gameDateLabel(text, at, content.calendar) }]
            : [];
        }),
      },
    ];
  });
}

/** Codes by the places where they are typed. Every level of a big place has a line of its own. */
function codes({ game, content, text }: TopicSource): Topic[] {
  const { core } = game.state;
  const places = new Map<LocationId, NotedCode[]>();
  for (const code of notedCodes(core)) {
    const known = places.get(code.location);
    if (known) {
      known.push(code);
    } else {
      places.set(code.location, [code]);
    }
  }
  const found = [...places].map(([location, list]) => {
    const facility = facilityTemplate(content, location);
    const level = facility?.levels.findIndex(({ id }) => id === location) ?? 0;
    const site = facility && facility.levels.length > 1 ? facility : undefined;
    const own = core.world?.locations[location]?.nameKey ?? `${location}.name`;
    const name = text.t(facility?.nameKey ?? own);
    const unused = list.filter(({ spent }) => !spent).length;
    const count = text.t("ui.notebook.count", { count: list.length });
    const levelName = text.t("ui.notebook.level", { level: level + 1 });
    return {
      site: site?.id,
      level,
      topic: {
        id: location,
        title: site ? levelName : name,
        under: unused ? text.t("ui.notebook.unused", { codes: count, count: unused }) : count,
        heading: { title: name, ...(site && { under: levelName }) },
        group: site ? name : text.t("ui.notebook.elsewhere"),
        notes: [],
        codes: list,
      } satisfies Topic,
    };
  });
  const sites = [...new Set(found.flatMap(({ site }) => site ?? []))];
  const big = sites.flatMap((id) =>
    found.filter(({ site }) => site === id).sort((a, b) => a.level - b.level),
  );
  const small = found.filter(({ site }) => !site);
  // With no big places around, there is nothing for the small ones to differ from.
  return [
    ...big.map(({ topic }) => topic),
    ...small.map(({ topic: { group, ...topic } }) => (big.length ? { ...topic, group } : topic)),
  ];
}
