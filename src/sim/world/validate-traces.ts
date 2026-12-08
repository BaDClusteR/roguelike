import { isScriptKey } from "../script/types";
import type { ContentRegistry } from "../templates";
import type { TraceTarget } from "./traces";
import { traceTargets } from "./traces";

export function validateTraces(
  content: ContentRegistry,
  source?: (key: string) => string | undefined,
): void {
  const traces = content.traces;
  if (!traces || !content.facilities?.length) {
    return;
  }
  function require(valid: unknown, detail: string): asserts valid {
    if (!valid) {
      throw new Error(`Invalid facility trace: ${detail}.`);
    }
  }
  const sites = (content.facilities ?? []).filter(({ traces }) => !!traces);
  const possible = (targets: readonly TraceTarget[]) =>
    sites.some(
      (site) => traceTargets(site, targets, new Set(site.levels.map(({ id }) => id))).length > 0,
    );
  const { materials } = traces;
  const objects = [
    materials.sign,
    materials.remains,
    materials.locker,
    materials.safe,
    materials.wreckage,
    materials.barricade,
    materials.bed,
  ];
  require(objects.every((id) => !!content.objects?.[id]), "unknown object material");
  require(Object.values(materials.papers)
    .concat(materials.badge, materials.keycard, materials.loot)
    .every((id) => !!content.items?.[id]), "unknown item material");
  require(content.tiles[materials.debris]?.passable &&
    content.tiles[materials.charred]?.destructible, "invalid debris or barricade");
  require(!materials.terminal ||
    !!content.terminals?.[materials.terminal], "unknown staff terminal");

  for (const [id, document] of Object.entries(traces.documents)) {
    require(isScriptKey(id) && document.pages.length > 0, `empty or invalid document ${id}`);
    if (source) {
      for (const key of [document.title, ...document.pages]) {
        const line = source(key);
        require(line !== undefined, `missing text ${key}`);
        for (const [, name] of line.matchAll(/\{([\w]+)(?::[^{}]+)?\}/gu)) {
          require(name &&
            Object.hasOwn(document.params ?? {}, name), `keyword ${name} has no source in ${key}`);
        }
      }
    }
  }
  for (const [id, scene] of Object.entries(traces.scenes)) {
    require(isScriptKey(id) &&
      possible(scene.targets) &&
      !!traces.documents[scene.document], `no available room or document for scene ${id}`);
    require(!scene.object || !!content.objects?.[scene.object], `unknown object for scene ${id}`);
    require(!scene.creature ||
      !!content.creatures[scene.creature], `unknown creature for scene ${id}`);
  }
  for (const [id, pattern] of Object.entries(traces.patterns)) {
    require(isScriptKey(id) &&
      pattern.barriers.length &&
      pattern.holders.length &&
      pattern.clues.length &&
      pattern.texts.length &&
      pattern.texts.every(
        (key) => !!traces.documents[key],
      ), `pattern ${id} has an empty slot or missing text`);
    const longestSite = Math.max(
      0,
      ...sites
        .filter((site) => site.traces?.patterns?.includes(id))
        .map(({ levels }) => levels.length),
    );
    require(new Set(pattern.texts).size === pattern.texts.length &&
      pattern.texts.length >= longestSite, `pattern ${id} repeats a text within a site`);
  }
  for (const [id, story] of Object.entries(traces.stories)) {
    const earlier = new Set<string>();
    require(story.fragments.length &&
      sites.some(({ traces }) =>
        traces?.staff?.some(({ title }) => title === story.staffJob),
      ), `story ${id} needs a member of staff`);
    for (const fragment of story.fragments) {
      require(!earlier.has(fragment.id) &&
        (!fragment.after || earlier.has(fragment.after)) &&
        !!traces.documents[fragment.document] &&
        possible(fragment.targets), `invalid fragment ${id}.${fragment.id}`);
      earlier.add(fragment.id);
    }
  }
  for (const site of sites) {
    const rules = site.traces!;
    require(Number.isSafeInteger(rules.sceneLimit) &&
      rules.sceneLimit >= 0, `invalid scene limit in ${site.id}`);
    require((rules.patterns ?? []).every(
      (id) => !!traces.patterns[id],
    ), `unknown pattern in ${site.id}`);
    require((rules.staff ?? []).every(
      (job) =>
        !!rules.cabinRole &&
        !!content.roomRoles?.[rules.cabinRole] &&
        Number.isSafeInteger(job.count) &&
        job.count >= 0 &&
        Number.isSafeInteger(job.clearance) &&
        job.fates.length &&
        job.workRoles.some((role) => !!content.roomRoles?.[role]),
    ), `invalid staff role in ${site.id}`);
  }
}
