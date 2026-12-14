import { powered } from "../world/facility";
import { reputation } from "../rules/reputation";
import { effectiveStats } from "../rules/combat";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { Condition } from "./types";
import { dayPeriod } from "../world/schedule";
import { localWeather } from "../world/weather";

export interface ConditionContext {
  readonly state: DeepReadonly<GameView>;
  readonly content: ContentRegistry;
  readonly subject: DeepReadonly<Entity> | undefined;
  readonly speaker?: DeepReadonly<Entity>;
}

type Check<K extends Condition["type"]> = (
  condition: Condition & { type: K },
  context: ConditionContext,
) => boolean;

export const conditionHandlers = {
  powered: ({ circuit }, { state }) => powered(state.location, { circuit }, state.core.world),
  npcAt({ npc, location }, { state }) {
    const world = state.core.world;
    const named = Object.hasOwn(world?.npcs ?? {}, npc) && world?.npcs?.[npc];
    return !!named && !named.dead && named.location === location && !world?.offstage?.[npc];
  },
  timeOfDay({ period }, { content, state }) {
    return dayPeriod(content, state.core.time) === period;
  },
  weather({ kind }, { content, state }) {
    return localWeather(content, state.core, state.location)?.kind === kind;
  },
  questStage: ({ quest, stage }, { state }) => {
    const progress = state.core.quests?.[quest];
    return progress?.status === "active" && progress.stage === stage;
  },
  questStatus: ({ quest, status }, { state }) =>
    (state.core.quests?.[quest]?.status ?? "unstarted") === status,
  reputation: ({ faction, atLeast }, { state, speaker }) => {
    const group = faction ?? speaker?.faction;
    return group !== undefined && reputation(state.core, group) >= atLeast;
  },
  flag: ({ key, equals }, { state }) =>
    Object.hasOwn(state.core.flags ?? {}, key) && state.core.flags?.[key] === equals,
  hasItem: ({ item, count = 1 }, { subject }) =>
    (subject?.inventory?.items.reduce(
      (total, entry) => total + (entry.templateId === item ? entry.count : 0),
      0,
    ) ?? 0) >= count,
  psi: ({ atLeast }, { subject }) => !!subject?.psi && subject.psi.points >= atLeast,
  stat: ({ stat, atLeast }, { content, subject }) =>
    !!subject && effectiveStats(content, subject)[stat] >= atLeast,
  all: ({ of }, context) => of.every((child) => evaluateCondition(child, context)),
  any: ({ of }, context) => of.some((child) => evaluateCondition(child, context)),
  not: ({ of }, context) => !evaluateCondition(of, context),
} satisfies { [K in Condition["type"]]: Check<K> };

export function evaluateCondition(
  condition: Condition | undefined,
  context: ConditionContext,
): boolean {
  if (!condition) {
    return true;
  }
  const handler = conditionHandlers[condition.type] as (
    condition: Condition,
    context: ConditionContext,
  ) => boolean;
  return handler(condition, context);
}
