import { calendarAt } from "../../core/calendar";
import type { CalendarStart } from "../../core/calendar";
import { cellIndex } from "../../core/grid";
import type { Rng } from "../../core/rng";
import { TICKS_PER_SECOND } from "../../core/time";
import type { DialogLine } from "../../dialog/types";
import type { ItemInstance, ItemTemplateId } from "../../state/items";
import type { Entity } from "../../state/state";
import type { TerminalId } from "../../terminal/types";
import type { IncidentDispatch, IncidentPlan, IncidentRoute, IncidentTopic } from "../incident";
import type { StaffMember } from "../traces";
import type { IncidentSite } from "./containment";
import { cardinalCells, reachableCells } from "./sections";

const minuteTicks = TICKS_PER_SECOND * 60;
const dateAt = (start: CalendarStart, minute: number) => calendarAt(start, minute * minuteTicks);

export function placeIncidentCorrespondence(
  history: IncidentPlan,
  { content, location, map, plan, entry }: IncidentSite,
  staff: readonly StaffMember[],
  routes: readonly IncidentRoute[],
  terminalRoles: readonly string[],
  addFloorItem: (cell: number, item: ItemInstance) => void,
  logCell: number,
  rng: Rng,
): void {
  const traces = content.traces!;
  const rules = traces.incident!;
  const local = new Map(staff.map((person) => [person.id, person]));
  const paths = new Map(routes.map((route) => [route.staff, route]));
  const entities = location.entities;
  const cell = ({ position }: Entity) => cellIndex(position!, location.width);
  const ref = ({ id }: StaffMember) => ({ id, facility: plan.id });
  const owner = (entity: Entity, person: StaffMember) =>
    entity.staff?.facility === plan.id && entity.staff.id === person.id;
  const room = (index: number) => map.rooms[map.byCell[index]! - 1]?.role ?? "empty";
  const staffDesk: TerminalId = "terminal.incidentDesk";
  const paper = traces.materials.papers.paper;
  const device = traces.materials.papers.device;
  const roomEntities = new Map<number, Entity[]>();
  const lockers = new Map<string, Entity>();
  const blocked = new Set<number>();
  for (const entity of Object.values(entities)) {
    if (!entity.position) {
      continue;
    }
    const at = cell(entity);
    const id = map.byCell[at]! - 1;
    if (!roomEntities.has(id)) {
      roomEntities.set(id, []);
    }
    roomEntities.get(id)!.push(entity);
    if (entity.object === traces.materials.locker && entity.staff) {
      lockers.set(entity.staff.id, entity);
    }
    if (
      entity.terminal ||
      (entity.object && content.objects?.[entity.object]?.pushStrength !== undefined)
    ) {
      blocked.add(at);
    }
  }
  const passable = (at: number) =>
    !blocked.has(at) &&
    (location.doors?.[at]
      ? !location.doors[at]?.locked && !location.doors[at]?.powered
      : content.tiles[location.tiles[at]!]?.passable === true);
  const access = () => reachableCells(location, entry, passable);
  const desk = content.facilities?.find(({ id }) => id === plan.id)?.traces?.desk;
  function terminal(person: StaffMember) {
    const found = roomEntities.get(person.work.room) ?? [];
    const room = map.rooms[person.work.room];
    if (!room || !terminalRoles.includes(room.role)) {
      return;
    }
    const previous =
      found.find((entity) => entity.terminal && owner(entity, person)) ??
      found.find(({ terminal }) => terminal);
    if (previous) {
      return previous;
    }
    const station = found.find(
      (entity) =>
        entity.object === desk &&
        cardinalCells(location, cell(entity)).some(
          (near) =>
            !location.doors?.[near] &&
            content.tiles[location.tiles[near]!]?.stainSurface === "wall",
        ),
    );
    if (station && content.terminals?.[staffDesk]) {
      const at = cell(station);
      const before = access();
      if (!before.has(at)) {
        return;
      }
      blocked.add(at);
      if (access().size !== before.size - 1) {
        blocked.delete(at);
        return;
      }
      const replacement: Entity = {
        id: station.id,
        position: station.position,
        terminal: staffDesk,
        staff: ref(person),
        powered: { circuit: room.zone },
      };
      entities[station.id] = replacement;
      const index = found.indexOf(station);
      found[index] = replacement;
      return replacement;
    }
  }
  const dayBefore = { ...history.start, day: history.start.day - 1, hour: 10, minute: 0 };
  const alarm = history.events.find(({ phase }) => phase === "alarm")!.minute;
  function letters(
    topic: IncidentTopic,
    sender: StaffMember,
    recipient: StaffMember,
    tone: IncidentPlan["pairs"][number]["relation"],
    medium: "mail" | "pda",
    start: CalendarStart,
    minute: number,
  ): IncidentDispatch[] {
    const id = `incident.${sender.id}.${topic.id}`;
    const variant = rng.int(0, topic.variants - 1);
    const mode = tone === "friends" || topic.private ? "vocative" : "address";
    const key = `incident.topic.${topic.id}.${variant}`;
    const subjectKey = `incident.subject.${topic.id}`;
    const reached = paths.get(recipient.id);
    const address = (person: StaffMember) =>
      ({ kind: "staff", staff: ref(person), field: mode }) as const;
    const discussed = (index: number) => ({ kind: "room", role: room(index) }) as const;
    const first: IncidentDispatch = {
      id,
      subjectKey,
      senderKey: "incident.sender",
      sender: ref(sender),
      ...(mode === "vocative" && { informal: true }),
      date: dateAt(start, minute),
      textKey: `${key}.${tone}.first`,
      params: {
        recipient: address(recipient),
        room: discussed(
          topic.id === "hide"
            ? (reached?.target ?? reached?.start ?? 0)
            : (paths.get(sender.id)?.start ?? 0),
        ),
      },
    };
    const reply: IncidentDispatch = {
      id: `${id}.reply`,
      subjectKey,
      senderKey: topic.personnel ? "incident.personnel" : "incident.sender",
      ...(!topic.personnel && { sender: ref(recipient) }),
      ...(!topic.personnel && mode === "vocative" && { informal: true }),
      date: dateAt(start, minute + (medium === "mail" ? rng.int(2, 13) : 1)),
      textKey: `${key}.${tone}.reply`,
      params: {
        recipient: address(sender),
        room: discussed(
          topic.id === "hide" ? (reached?.target ?? reached?.start ?? 0) : (reached?.start ?? 0),
        ),
      },
      ...((medium === "mail" || topic.personnel) && {
        quote: { textKey: first.textKey, params: first.params },
      }),
    };
    return [first, reply];
  }
  const paperIn = (
    person: StaffMember,
    templateId: ItemTemplateId,
    readable?: ItemInstance["readable"],
  ) => {
    const locker = lockers.get(person.id);
    if (locker) {
      locker.inventory ??= { items: [] };
      locker.inventory.items.push({ id: 0, templateId, count: 1, readable });
    }
  };
  function pda(person: StaffMember, dispatches: readonly IncidentDispatch[]) {
    const path = paths.get(person.id);
    if (path) {
      const loss = path.events.find(({ kind }) => kind === "loss");
      addFloorItem(loss?.cell ?? (path.outcome === "escaped" ? path.start : path.end), {
        id: 0,
        templateId: device,
        count: 1,
        staff: ref(person),
        readable: { id: `incident.pda.${person.id}`, template: "incidentPda", dispatches },
      });
    }
  }
  const recorded = (recipient: Entity, messages: readonly IncidentDispatch[]) => {
    recipient.recordedMail = [...(recipient.recordedMail ?? []), ...messages];
  };
  for (const pair of history.pairs) {
    const first = local.get(pair.first);
    const second = local.get(pair.second);
    if (!first || !second) {
      continue;
    }
    const dispatches: IncidentDispatch[] = [];
    const everyday = rules.everyday.find(({ id }) => id === pair.everyday);
    if (everyday) {
      const desk = everyday.medium !== "pda" && (terminal(second) || terminal(first));
      const messages = letters(
        everyday,
        first,
        second,
        pair.relation,
        desk ? "mail" : "pda",
        dayBefore,
        rng.int(5, 190),
      );
      if (desk) {
        recorded(desk, messages);
      } else {
        dispatches.push(...messages);
      }
      if (everyday.item) {
        paperIn(second, everyday.item);
      }
      if (everyday.note) {
        paperIn(first, paper, {
          id: `incident.debt.${first.id}`,
          template: "incidentDebt",
          params: { staff: { kind: "staff", staff: ref(second), field: "name" } },
        });
      }
    }
    const episode = rules.emergency.find(({ id }) => id === pair.emergency)!;
    const desk = episode.id === "cries" && rng.chance(45) && terminal(first);
    const minute =
      episode.id === "cries" ? 0 : alarm + (episode.id === "alarm" ? 0 : rng.int(2, 5));
    const emergency = letters(
      episode,
      first,
      second,
      pair.relation,
      desk ? "mail" : "pda",
      history.start,
      minute,
    );
    if (desk) {
      recorded(desk, emergency);
    } else {
      dispatches.push(...emergency);
    }
    if (dispatches.length) {
      pda(first, dispatches);
    }
    const helper = paths.get(second.id);
    if (
      episode.id === "help" &&
      helper?.intent === "help" &&
      helper.outcome !== "escaped" &&
      rng.chance(60)
    ) {
      addFloorItem(helper.end, { id: 0, templateId: rules.aid, count: 1 });
    }
  }
  const data: IncidentDispatch[] = history.events.map(
    ({ phase, minute, level, circuit }, index) => ({
      id: `incident.log.${index}`,
      textKey:
        phase === "intrusion"
          ? `incident.phase.${phase}.${history.scenario}`
          : `incident.phase.${phase}`,
      senderKey: "incident.control",
      subjectKey: "incident.log",
      date: dateAt(history.start, minute),
      params: {
        level: { kind: "location", id: level },
        ...(circuit && { circuit: { kind: "label", key: `facility.zone.${circuit}` } }),
      } satisfies DialogLine["params"],
    }),
  );
  addFloorItem(logCell, {
    id: 0,
    templateId: device,
    count: 1,
    readable: { id: `incident.log.${location.id}`, template: "incidentLog", dispatches: data },
  });
}
