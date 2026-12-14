import type { Translator } from "../i18n";
import { cellPoint } from "../sim/core/grid";
import { TICKS_PER_SECOND } from "../sim/core/time";
import { maximumHealth } from "../sim/rules/combat";
import type { ContentRegistry } from "../sim/templates";
import { terminalAt } from "../sim/terminal/terminal";
import type { ColorId } from "../ui/terminal";
import { healthColor } from "../ui/widgets/bar";
import { formatGameDate } from "../ui/game-time";
import { powerCircuitLabel } from "../ui/facility-power";
import type { InspectedFloor, MapEndpoint, MapLink } from "./dungeon-inspection";
import { RETURN_VISIT } from "../sim/world/generators/route";
import { routeColor, sameEndpoint } from "./dungeon-inspection";
import type { InspectionFeedback } from "./dungeon-preview-actions";

export interface InspectionLine {
  readonly text: string;
  readonly color: ColorId;
  readonly jump?: MapEndpoint;
}

export function inspectionCard(
  text: Translator,
  content: ContentRegistry,
  floors: ReadonlyMap<number, InspectedFloor>,
  floor: InspectedFloor,
  selected: MapEndpoint | undefined,
  links: readonly MapLink[],
  feedback?: InspectionFeedback,
  showRoute = false,
) {
  const lines: InspectionLine[] = [];
  const push = (value: string, color: ColorId = "dim", jump?: MapEndpoint) =>
    lines.push({ text: value, color, jump });
  const { facility, graph } = floor;
  const route = showRoute ? floor.route : undefined;
  const coordinates = (point: MapEndpoint) => {
    const target = floors.get(point.floor)!;
    const { x, y } = cellPoint(point.cell, target.width);
    return text.t(point.floor === floor.depth ? "dev.inspect.coords" : "dev.inspect.remoteCoords", {
      x,
      y,
      floor: point.floor,
    });
  };
  const site = (key: string, point: MapEndpoint, color: ColorId) => {
    const target = floors.get(point.floor)!;
    const label = target.cells[point.cell]?.label ?? "dev.inspect.terrain";
    push(`${text.t(key)} ${text.t(label)} ${coordinates(point)}`, color, point);
  };

  if (!selected) {
    push(text.t(floor.definition.nameKey), "text");
    push(
      text.t("dev.inspect.summary", {
        width: floor.width,
        height: floor.height,
        sections: graph.sections.length,
      }),
    );
    push("");
    if (route) {
      const finish = route.path.at(-1);
      if (finish === undefined) {
        push(text.t("dev.inspect.route.blocked"), "warn");
      } else {
        push(
          text.t("dev.inspect.route.length", {
            count: route.path.length - 1 + route.controls.length,
          }),
          "routeMain",
        );
        site("dev.inspect.route.start", floor.on(route.path[0]!), "routeMain");
        for (const cell of route.controls) {
          site("dev.inspect.route.use", floor.on(cell), "routeMain");
        }
        site("dev.inspect.route.finish", floor.on(finish), "routeMain");
      }
      push("");
      push(text.t("dev.inspect.route.near"), "routeNear");
      push(text.t("dev.inspect.route.far", { count: route.maximum }), "routeFar");
      if (route.distance.includes(RETURN_VISIT)) {
        push(text.t("dev.inspect.route.return"), "routeReturn");
      }
      push(text.t("dev.inspect.route.note"));
      return lines;
    }
    push(text.t("dev.inspect.prompt"));
    for (const { id } of floor.zones) {
      push(
        text.t(floor.hasPower(id) ? "log.powerOn" : "log.powerOff", {
          circuit: `facility.zone.${id}`,
        }),
        floor.hasPower(id) ? "ok" : "dim",
      );
    }
    return lines;
  }

  const { cell } = selected;
  const tile = floor.cells[cell]!;
  push(`${text.t(tile.label)} ${coordinates(selected)}`, "text");
  if (route) {
    const cost = route.distance[cell]!;
    const room = graph.byCell[cell]!;
    const closest = route.roomDistance[room];
    const label =
      cost === 0 ? "main" : cost === RETURN_VISIT ? "return" : cost < 0 ? "none" : "cost";
    push(text.t(`dev.inspect.route.${label}`, { count: cost }), routeColor(cost, route.maximum));
    if (graph.sections[room]?.kind === "room" && closest !== undefined && closest >= 0) {
      push(
        text.t("dev.inspect.route.room", { count: closest }),
        routeColor(closest, route.maximum),
      );
    }
  }
  if (feedback) {
    push(feedback.label, feedback.error ? "warn" : "ok");
  }
  if (cell === floor.at(floor.definition.entry) && tile.label !== "dev.inspect.entry") {
    push(text.t("dev.inspect.entry"));
  }
  const exit = floor.exitsByCell.get(cell);
  const destination =
    exit && [...floors.values()].find(({ definition }) => definition.id === exit.destination);
  if (exit) {
    push(
      text.t("dev.inspect.destination", { name: `${exit.destination}.name` }),
      "hero",
      destination?.on(destination.at(exit.arrival)),
    );
  }
  const entity = floor.entitiesByCell.get(cell);
  if (entity?.actor) {
    const hp = entity.health?.hp;
    const max = maximumHealth(content, entity);
    if (hp !== undefined && max !== undefined) {
      push(text.t("dev.inspect.health", { hp, max }), healthColor(hp, max));
    }
    const faction = entity.faction && content.factionNames?.[entity.faction];
    if (faction) {
      push(text.t(faction));
    }
    if (entity.inventory?.items.length) {
      push(text.t("dev.inspect.inventory"), "text");
    }
  }
  const staff = (id: string) => floor.plan?.traces?.staff.find((member) => member.id === id);
  const identity = entity?.staff ?? entity?.item?.staff;
  const person = identity && staff(identity.id);
  const staffName = (member: NonNullable<typeof person>) =>
    text.t("trace.name.full.nom", {
      first: { kind: "nounKey", key: member.name },
      last: { kind: "nounKey", key: member.surname },
    });
  if (person) {
    push(staffName(person), "text");
    const job = content.facilities?.find(({ id }) => id === identity?.facility)?.traces?.staff?.[
      Number(person.job)
    ];
    if (job) {
      push(text.t(job.title));
    }
    const route = facility?.traces?.routes?.find(({ staff }) => staff === person.id);
    if (route) {
      const start = floor.plan?.traces?.incident?.start;
      const clock = (minute: number) => formatGameDate(minute * TICKS_PER_SECOND * 60, start).time;
      push("", "dim");
      push(text.t("dev.inspect.incident.route"), "text");
      push(text.t(`dev.inspect.incident.intent.${route.intent}`), "hero", floor.on(route.target));
      for (const event of route.events) {
        push(
          `${clock(event.minute)}  ${text.t(`dev.inspect.incident.event.${event.kind}`)}`,
          "warn",
          floor.on(event.cell),
        );
      }
      push(
        `${clock(route.at)}  ${text.t(`dev.inspect.incident.outcome.${route.outcome}`)}`,
        "text",
        floor.on(route.end),
      );
    }
  }
  const circuit =
    entity?.controls?.circuit ??
    entity?.powered?.circuit ??
    floor.doors[cell]?.powered?.circuit ??
    exit?.powered?.circuit;
  if (circuit) {
    push(
      text.t(floor.hasPower(circuit) ? "log.powerOn" : "log.powerOff", {
        circuit: powerCircuitLabel(circuit),
      }),
      "tech",
    );
  }
  const documentTitle = (template: string) => {
    const title = content.traces?.documents[template]?.title;
    if (title) {
      push(text.t(title), "item");
    }
  };
  const readable = entity?.readable ?? entity?.item?.readable;
  if (readable) {
    documentTitle(readable.template);
  }
  const terminal = terminalAt(content, entity);
  if (terminal) {
    for (const { subjectKey } of terminal.mail) {
      push(text.t(subjectKey), "item");
    }
  }
  for (const item of entity?.inventory?.items ?? []) {
    const name = content.items?.[item.templateId]?.nameKey;
    if (name) {
      push(
        item.count === 1 ? text.t(name) : text.t("dev.inspect.stack", { name, count: item.count }),
        "item",
      );
    }
    if (item.readable) {
      documentTitle(item.readable.template);
    }
  }

  for (const link of links) {
    push("");
    const label = text.t(`dev.inspect.method.${link.method}`);
    push(link.code ? text.t("dev.inspect.code", { label, code: link.code }) : label, "hero");
    if (link.clue) {
      site("dev.inspect.clue", link.clue, "item");
    }
    site("dev.inspect.holder", link.holder, "tech");
    site("dev.inspect.target", link.target, "warn");
  }

  const room = facility?.rooms[(facility.byCell[cell] ?? 0) - 1];
  const section = graph.sections[graph.byCell[cell]!];
  if (room || section) {
    push("");
  }
  if (room) {
    const name = content.roomRoles?.[room.role]?.nameKey ?? `facility.room.${room.role}`;
    push(text.t("dev.inspect.room", { id: room.id, name }), "text");
    push(text.t(`facility.zone.${room.zone}`));
    if (room.remark) {
      push(text.t(room.remark));
    }
    for (const { id } of facility?.traces?.scenes.filter((scene) => scene.room === room.id) ?? []) {
      const template = content.traces?.scenes[id]?.document;
      if (template) {
        documentTitle(template);
      }
    }
    for (const { kind } of facility?.traces?.events.filter((event) => event.room === room.id) ??
      []) {
      push(text.t(`dev.inspect.event.${kind}`), "warn");
    }
    for (const member of floor.plan?.traces?.staff ?? []) {
      const name = staffName(member);
      for (const role of ["cabin", "work"] as const) {
        if (member[role].level === floor.definition.id && member[role].room === room.id) {
          push(text.t(`dev.inspect.staff.${role}`, { name }));
        }
      }
    }
  } else if (section) {
    push(text.t(`dev.inspect.section.${section.kind}`), "text");
  }

  for (const { room: roomId, cell: fragmentCell, story } of facility?.traces?.fragments ?? []) {
    if (roomId !== room?.id && fragmentCell !== cell) {
      continue;
    }
    const storyTitle = content.traces?.stories[story]?.name;
    if (storyTitle && !sameEndpoint(selected, floor.on(fragmentCell))) {
      push(
        `› ${text.t(storyTitle)} ${coordinates(floor.on(fragmentCell))}`,
        "item",
        floor.on(fragmentCell),
      );
    } else if (storyTitle) {
      push(text.t(storyTitle), "item");
    }
  }
  return lines;
}
