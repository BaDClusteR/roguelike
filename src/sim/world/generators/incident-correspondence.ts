import { standsInWay } from "../../rules/terrain";
import { calendarAt } from "../../core/calendar";
import type { CalendarStart } from "../../core/calendar";
import { cellIndex } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import { TICKS_PER_SECOND } from "../../core/time";
import type { DialogLine } from "../../dialog/types";
import type { ItemInstance, ItemTemplateId } from "../../state/items";
import type { Entity } from "../../state/state";
import type { TerminalId } from "../../terminal/types";
import type { IncidentDispatch, IncidentPlan, IncidentRoute, IncidentTopic } from "../incident";
import { incidentMinute, shiftCallout } from "../incident";
import { pdaDevice } from "../traces";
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
  journalId?: TerminalId,
  keepPda?: (person: StaffMember, item: ItemInstance) => boolean,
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
  const signedRoom = (index: number | undefined) => {
    const role = index === undefined ? undefined : map.rooms[map.byCell[index]! - 1]?.role;
    return role && role !== "empty" ? ({ kind: "room", role } as const) : undefined;
  };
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
    // The main locker of a person stands where they live, others may be kept at work.
    if (
      entity.object === traces.materials.locker &&
      entity.staff &&
      (!lockers.has(entity.staff.id) ||
        plan.traces?.staff.some(
          (person) => person.id === entity.staff?.id && person.cabin.room === id,
        ))
    ) {
      lockers.set(entity.staff.id, entity);
    }
    if (entity.terminal || standsInWay(content, entity.object)) {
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
    const previous = found.find((entity) => entity.terminal && owner(entity, person));
    if (previous) {
      return previous;
    }
    const unassigned = found.find(
      ({ terminal, staff }) =>
        terminal &&
        terminal !== journalId &&
        !staff &&
        !content.terminals?.[terminal]?.surveillance &&
        !content.terminals?.[terminal]?.mail.some(({ params }) => params?.["code"]),
    );
    if (unassigned) {
      const replacement = { ...unassigned, staff: ref(person) };
      found[found.indexOf(unassigned)] = replacement;
      entities[unassigned.id] = replacement;
      return replacement;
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
  const alarm = incidentMinute(history, location.id, "alarm");
  const intrusion = incidentMinute(history, location.id, "intrusion");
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
    const room =
      topic.roomSource === "shelter"
        ? signedRoom(paths.get(recipient.id)?.target)
        : topic.roomSource === "sender"
          ? signedRoom(paths.get(sender.id)?.start)
          : undefined;
    if (topic.roomSource && !room) {
      return [];
    }
    const address = (person: StaffMember) =>
      ({ kind: "staff", staff: ref(person), field: mode }) as const;
    const first: IncidentDispatch = {
      id,
      subjectKey,
      senderKey: "incident.sender",
      sender: ref(sender),
      ...(!topic.personnel && { recipient: ref(recipient) }),
      ...(mode === "vocative" && { informal: true }),
      date: dateAt(start, minute),
      textKey: `${key}.${tone}.first`,
      params: {
        recipient: address(recipient),
        ...(room && topic.roomSource === "sender" && { room }),
      },
    };
    const reply: IncidentDispatch = {
      id: `${id}.reply`,
      subjectKey,
      senderKey: topic.personnel ? "incident.personnel" : "incident.sender",
      ...(!topic.personnel && { sender: ref(recipient) }),
      recipient: ref(sender),
      ...(!topic.personnel && mode === "vocative" && { informal: true }),
      date: dateAt(start, minute + (medium === "mail" ? rng.int(2, 13) : 1)),
      textKey: `${key}.${tone}.reply`,
      params: {
        recipient: address(sender),
        ...(room && topic.roomSource === "shelter" && { room }),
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
      if (!loss && path.outcome === "escaped") {
        return;
      }
      const id = `incident.pda.${person.id}`;
      const item: ItemInstance = {
        id: 0,
        templateId: device,
        count: 1,
        staff: ref(person),
        readable: {
          id,
          template: "incidentPda",
          dispatches,
          device: pdaDevice(plan.traces!.seed, id, ref(person)),
        },
      };
      if ((loss && loss.cell !== path.end) || !keepPda?.(person, item)) {
        addFloorItem(loss?.cell ?? path.end, item);
      }
    }
  }
  const recorded = (recipient: Entity, messages: readonly IncidentDispatch[]) => {
    recipient.recordedMail = [...(recipient.recordedMail ?? []), ...messages];
  };
  const threads = new Map<string, IncidentDispatch[]>();
  const thread = (person: StaffMember, messages: IncidentDispatch[]) => {
    threads.set(person.id, [...(threads.get(person.id) ?? []), ...messages]);
  };
  const dispatch = (
    id: string,
    sender: StaffMember,
    recipient: StaffMember,
    minute: number,
    key: string,
    room?: ReturnType<typeof signedRoom>,
  ): IncidentDispatch => ({
    id: `incident.${id}`,
    subjectKey: "incident.pda",
    textKey: `incident.${key}`,
    senderKey: "incident.sender",
    sender: ref(sender),
    recipient: ref(recipient),
    informal: true,
    date: dateAt(history.start, minute),
    params: {
      recipient: { kind: "staff", staff: ref(recipient), field: "vocative" },
      ...(room && { room }),
    },
  });
  function unanswered(id: string, sender: StaffMember, recipient: StaffMember, minute: number) {
    return Array.from({ length: rng.chance(30) ? 2 : 1 }, (_, index) =>
      dispatch(`${id}.ping.${index}`, sender, recipient, minute + index, `ping.${index}`),
    );
  }
  for (const pair of history.pairs) {
    const first = local.get(pair.first);
    const second = local.get(pair.second);
    if (!first || !second) {
      continue;
    }
    const dispatches: IncidentDispatch[] = [];
    const everyday = rules.everyday.find(({ id }) => id === pair.everyday);
    if (everyday) {
      const inbox = everyday.medium !== "pda" && !everyday.personnel && terminal(second);
      const response = everyday.medium !== "pda" && terminal(first);
      const messages = letters(
        everyday,
        first,
        second,
        pair.relation,
        inbox || response ? "mail" : "pda",
        dayBefore,
        rng.int(5, 190),
      );
      if (inbox && messages[0]) {
        recorded(inbox, [messages[0]]);
      }
      if (response && messages[1]) {
        recorded(response, [messages[1]]);
      }
      if (!inbox || !response) {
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
    if (shiftCallout(pair)) {
      const route = paths.get(second.id);
      if (pair.relation === "friends" && route && route.at > intrusion && rng.chance(65)) {
        const trapped = route.events.find(({ kind }) => kind === "trapped");
        const room = trapped && signedRoom(route.end);
        const variant = room ? rng.int(0, 2) : 0;
        const id = `substitute.${second.id}`;
        const minute = Math.min(route.at, intrusion + 1);
        if (variant !== 2) {
          dispatches.push(dispatch(id, second, first, minute, "substitute.panic"));
        }
        const last = variant === 0 ? minute : trapped!.minute + 1;
        if (variant > 0) {
          dispatches.push(
            dispatch(
              `${id}.trapped`,
              second,
              first,
              last,
              variant === 1 ? "substitute.trapped" : "substitute.both",
              room,
            ),
          );
        }
        if (rng.chance(58)) {
          dispatches.push(
            dispatch(`${id}.reply`, first, second, last + 1, `substitute.reply.${rng.int(0, 2)}`),
          );
        } else if (last + 2 < route.at && rng.chance(75)) {
          dispatches.push(...unanswered(id, second, first, last + 2));
        }
      }
      if (dispatches.length) {
        thread(second, dispatches);
      }
      continue;
    }
    if (alarm < intrusion && pair.relation === "friends" && rng.chance(53)) {
      const id = `warning.${first.id}`;
      dispatches.push(dispatch(id, first, second, alarm, `spread.${rng.int(0, 2)}`));
      if (rng.chance(65)) {
        dispatches.push(dispatch(`${id}.reply`, second, first, alarm + 1, "spread.reply"));
      } else {
        dispatches.push(...unanswered(id, first, second, alarm + 1));
      }
    }
    const episode = rules.emergency.find(({ id }) => id === pair.emergency)!;
    const desk = episode.id === "cries" && rng.chance(45) && terminal(second);
    const minute =
      episode.id === "cries"
        ? intrusion
        : Math.max(alarm, intrusion) + (episode.id === "alarm" ? 0 : rng.int(2, 5));
    const emergency = letters(
      episode,
      first,
      second,
      pair.relation,
      desk ? "mail" : "pda",
      history.start,
      minute,
    );
    if (emergency.length && rng.chance(23)) {
      emergency.pop();
      if (pair.relation === "friends" && minute + 2 < (paths.get(first.id)?.at ?? 0)) {
        emergency.push(...unanswered(`emergency.${first.id}`, first, second, minute + 2));
      }
    }
    if (desk && emergency[0]) {
      recorded(desk, [emergency[0]]);
      const replyDesk = terminal(first);
      if (replyDesk && emergency[1] && emergency[1].sender?.id === second.id) {
        recorded(replyDesk, [emergency[1]]);
      }
    }
    dispatches.push(...emergency);
    if (dispatches.length) {
      thread(first, dispatches);
      if (paths.get(first.id)?.outcome === "escaped") {
        thread(second, dispatches);
      }
    }
    const helper = paths.get(second.id);
    if (
      emergency.length &&
      episode.id === "help" &&
      helper?.intent === "help" &&
      helper.outcome !== "escaped" &&
      rng.chance(60)
    ) {
      addFloorItem(helper.end, { id: 0, templateId: rules.aid, count: 1 });
    }
  }
  const journal =
    journalId && Object.values(entities).find(({ terminal }) => terminal === journalId);
  const staffJob = (person: StaffMember) =>
    content.facilities?.find(({ id }) => id === plan.id)?.traces?.staff?.[Number(person.job)]
      ?.title;
  const postRng = new Rng(
    createRngState(deriveSeed(plan.levels[location.id]!.seed, "workstation mail")),
  );
  for (const station of rules.workstations ?? []) {
    const desk = Object.values(entities).find(({ terminal }) => terminal === station.terminal);
    if (!desk?.position) {
      continue;
    }
    const room = map.byCell[cell(desk)]! - 1;
    const person = staff.find(
      (member) => member.work.room === room && staffJob(member) === station.job,
    );
    const pool = staff.filter((other) => other.id !== person?.id);
    const records: IncidentDispatch[] = station.records.flatMap((textKey, index) => {
      if (index > 0 && !postRng.chance(65)) {
        return [];
      }
      const sender = !station.reports && pool.length ? postRng.pick(pool) : undefined;
      return [
        {
          id: `incident.workstation.${index}`,
          textKey,
          subjectKey: station.subject,
          senderKey: "incident.system",
          date: dateAt(dayBefore, 35 * index + postRng.int(1, 19)),
          ...(sender && { sender: ref(sender) }),
          ...(person && { recipient: ref(person) }),
        },
      ];
    });
    const assigned = person ? { ...desk, staff: ref(person) } : desk;
    entities[desk.id] = assigned;
    recorded(assigned, records);
  }
  if (journal && staff.length) {
    const sender = postRng.pick(staff);
    recorded(journal, [
      {
        id: "incident.guard.handover",
        textKey: `incident.guard.handover.${postRng.int(0, 2)}`,
        subjectKey: "incident.guard.subject",
        senderKey: "incident.sender",
        sender: ref(sender),
        date: dateAt(dayBefore, postRng.int(50, 115)),
      },
    ]);
  }
  const alerts: IncidentDispatch[] = [];
  for (const route of routes) {
    const trapped = route.events.find(({ kind }) => kind === "trapped");
    const person = local.get(route.staff);
    const room = signedRoom(route.end);
    if (!trapped || !person || !room || !rng.chance(88)) {
      continue;
    }
    const key = `incident.trapped.${person.id}`;
    const message: IncidentDispatch = {
      id: key,
      subjectKey: "incident.trapped.subject",
      senderKey: "incident.sender",
      sender: ref(person),
      date: dateAt(history.start, trapped.minute + 1),
      textKey: `incident.trapped.guard.${rng.int(0, 2)}`,
      params: { room },
    };
    alerts.push(message);
    const friendPair = history.pairs.find(
      (pair) =>
        !shiftCallout(pair) &&
        pair.relation === "friends" &&
        (pair.first === person.id || pair.second === person.id),
    );
    const friend =
      friendPair &&
      local.get(friendPair.first === person.id ? friendPair.second : friendPair.first);
    if (!friend || !rng.chance(75)) {
      continue;
    }
    const chat: IncidentDispatch[] = [
      {
        ...message,
        id: `${key}.friend`,
        recipient: ref(friend),
        informal: true,
        textKey: `incident.trapped.friend.${rng.int(0, 2)}`,
        params: {
          ...message.params,
          recipient: { kind: "staff", staff: ref(friend), field: "vocative" },
        },
      },
    ];
    if ((paths.get(friend.id)?.at ?? 0) > trapped.minute + 2 && rng.chance(62)) {
      chat.push({
        ...message,
        id: `${key}.reply`,
        sender: ref(friend),
        recipient: ref(person),
        informal: true,
        date: dateAt(history.start, trapped.minute + 2),
        textKey: `incident.trapped.reply.${rng.int(0, 2)}`,
        params: { recipient: { kind: "staff", staff: ref(person), field: "vocative" } },
      });
    } else if (trapped.minute + 3 < route.at && rng.chance(68)) {
      chat.push(...unanswered(`trapped.${person.id}`, person, friend, trapped.minute + 3));
    }
    thread(person, chat);
    thread(friend, chat);
  }
  for (const [id, dispatches] of threads) {
    const order = ({ date }: IncidentDispatch) => (date.day * 24 + date.hour) * 60 + date.minute;
    pda(
      local.get(id)!,
      dispatches.sort((a, b) => order(a) - order(b)),
    );
  }
  const data: IncidentDispatch[] = history.events
    .filter(({ level }) => !journal || level === location.id)
    .map(({ phase, minute, level, circuit }, index) => ({
      id: `incident.log.${index}`,
      textKey:
        phase === "intrusion"
          ? minute === 0
            ? `incident.phase.${phase}.breach`
            : "incident.phase.intrusion.spread"
          : `incident.phase.${phase}`,
      senderKey: "incident.control",
      subjectKey: journal ? `incident.log.${phase}` : "incident.log",
      date: dateAt(history.start, minute),
      params: {
        level: { kind: "location", id: level },
        ...(circuit && { circuit: { kind: "label", key: `facility.zone.${circuit}` } }),
      } satisfies DialogLine["params"],
    }));
  if (journal) {
    recorded(journal, [...data, ...alerts]);
    return;
  }
  const logId = `incident.log.${location.id}`;
  addFloorItem(logCell, {
    id: 0,
    templateId: device,
    count: 1,
    readable: {
      id: logId,
      template: "incidentLog",
      dispatches: data,
      device: pdaDevice(plan.traces!.seed, logId),
    },
  });
}
