import type { FurnitureRule, RoomRole } from "../../sim/world/facility";
import { roomFittings } from "./fittings";

const locker: FurnitureRule = { tile: 21, at: "wall", count: 3, perArea: 8 };
const table: FurnitureRule = { tile: 22, at: "center", count: 1 };
const bed: FurnitureRule = { object: "object.bed", at: "corner", count: 3, perArea: 7 };
const console: FurnitureRule = { object: "object.facilityConsole", at: "wall", count: 1 };
const racks: FurnitureRule = {
  tile: 28,
  at: "rows",
  count: 30,
  perArea: 3,
  variant: { tile: 29, chance: 45 },
};
const tank: FurnitureRule = { object: "object.facilityTank", at: "corner", count: 2, perArea: 10 };

const indoors = { room: true, minArea: 12 } as const;

interface Room extends Omit<RoomRole, "nameKey" | "descriptionKey" | "remarks" | "fittings"> {
  /** The sign on the door. */
  readonly name: string;
  /** What the Courier sees when looking around. */
  readonly description?: string;
  /** Thoughts that may come to the Courier's mind at the entrance. */
  readonly remarks?: { readonly chance: number; readonly lines: readonly string[] };
}

/** Kinds of rooms. Which of them a facility has is decided in facilities.ts. */
const rooms: Readonly<Record<string, Room>> = {
  empty: { name: "Пустое помещение" },
  guard: {
    name: "Пост охраны",
    description: "Из-за стола удобно следить за подходами к двери.",
    requires: indoors,
    prefers: { nearEntry: 3, gate: 16 },
    relax: ["minArea", "room"],
    furniture: [table, locker],
  },
  armory: {
    name: "Оружейная",
    description: "В шкафчиках остались крепления для оружия.",
    requires: indoors,
    prefers: { nearEntry: 1, nearRole: "guard" },
    relax: ["minArea", "room"],
    furniture: [locker],
  },
  cabin: {
    name: "Каюта",
    description: "У стены стоят койки и шкафчики для личных вещей.",
    requires: indoors,
    relax: ["minArea"],
    remarks: {
      chance: 50,
      lines: ["Здесь когда-то спали.", "Даже в таком месте у людей были свои углы."],
    },
    furniture: [bed, locker],
  },
  lockerRoom: {
    name: "Раздевалка",
    description: "Вдоль стен стоят шкафчики для сменной одежды и личных вещей.",
    requires: indoors,
    furniture: [{ ...locker, count: 8, perArea: 4 }],
  },
  serviceLockerRoom: {
    name: "Служебная раздевалка",
    description: "Раздевалка обслуживающего персонала.",
    requires: indoors,
    furniture: [],
    unraided: true,
  },
  washroomMen: { name: "Мужской туалет", requires: indoors, furniture: [], unraided: true },
  washroomWomen: { name: "Женский туалет", requires: indoors, furniture: [], unraided: true },
  washroomStall: { name: "Кабинка", requires: indoors, furniture: [], unraided: true },
  mess: {
    name: "Столовая",
    description: "На столе видны круги от кружек.",
    requires: indoors,
    furniture: [table, locker],
  },
  washroom: {
    name: "Санузел",
    description: "Вдоль стены тянутся трубы.",
    requires: indoors,
    furniture: [tank],
    unraided: true,
  },
  infirmary: {
    name: "Медпункт",
    description: "На стенах остались крепления для медицинского оборудования.",
    requires: indoors,
    prefers: { template: "surgery" },
    furniture: [bed, locker],
    lightSwitch: true,
    always: true,
  },
  office: {
    name: "Кабинет",
    description: "Пульт развёрнут к рабочему столу.",
    requires: indoors,
    furniture: [table, console],
    lightSwitch: true,
  },
  laboratory: {
    name: "Лаборатория",
    description: "У рабочего стола стоят баки.",
    requires: indoors,
    prefers: { template: "surgery" },
    furniture: [table, tank],
    lightSwitch: true,
  },
  server: {
    name: "Серверная",
    description: "Между стойками оставлен узкий проход.",
    requires: indoors,
    prefers: { template: "server" },
    furniture: [racks, console],
    lightSwitch: true,
  },
  storage: {
    name: "Склад",
    description: "У стен оставлено место для грузов и тары.",
    requires: indoors,
    prefers: { template: "storage" },
    furniture: [locker],
  },
  pantry: {
    name: "Кладовая",
    description: "Низкие шкафчики годились для хранения припасов.",
    requires: indoors,
    furniture: [locker],
  },
  cells: {
    name: "Камеры содержания",
    description: "Вдоль стен видны крепления для оборудования.",
    requires: indoors,
    prefers: { template: "cells" },
    furniture: [bed],
  },
  generator: {
    name: "Генераторная",
    description: "Щит распределяет ток между устройствами зоны.",
    requires: { room: true, minArea: 18 },
    prefers: { deep: 2, template: "engineering" },
    relax: ["minArea", "room"],
    remarks: { chance: 100, lines: ["Щит ещё цел. Может, получится дать свет."] },
    furniture: [tank, console],
  },
  switchboard: {
    name: "Щитовая",
    description: "К пульту уходят пучки проводов.",
    requires: indoors,
    relax: ["minArea", "room"],
    furniture: [console],
  },
  ventilation: {
    name: "Вентиляционная",
    description: "За перегородками видны вентиляционные каналы.",
    requires: indoors,
    furniture: [tank],
  },
  bridge: {
    name: "Мостик",
    description: "Пульт стоит у рабочего стола вахты.",
    requires: indoors,
    prefers: { template: "bridge" },
    relax: ["minArea", "room"],
    furniture: [console, table],
  },
  hold: {
    name: "Грузовой отсек",
    description: "У стен вмонтированы крепления для груза.",
    requires: indoors,
    prefers: { template: "storage" },
    furniture: [locker, tank],
  },
  den: {
    name: "Логово",
    description: "В стороне от прохода хватает укрытий.",
    requires: { deadEnd: true },
  },
  cache: {
    name: "Тупик",
    description: "Ход упирается в глухую стену.",
    requires: { deadEnd: true },
  },
  flooded: {
    name: "Сырой ход",
    description: "У самой земли тянет сыростью.",
    requires: { minArea: 7 },
    furniture: [{ tile: 23, at: "center", count: 7, perArea: 5 }],
  },
};

const remarkKey = (id: string, index: number) => `facility.remark.${id}${index ? index + 1 : ""}`;

export const roomRoles: Readonly<Record<string, RoomRole>> = Object.fromEntries(
  Object.entries(rooms).map(([id, { name: _name, description, remarks, ...rules }]) => [
    id,
    {
      ...rules,
      ...(roomFittings[id] && { fittings: roomFittings[id] }),
      nameKey: `facility.room.${id}`,
      ...(description && { descriptionKey: `facility.room.${id}.description` }),
      ...(remarks && {
        remarks: {
          chance: remarks.chance,
          keys: remarks.lines.map((_, index) => remarkKey(id, index)),
        },
      }),
    },
  ]),
);

export const roomTexts: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(rooms).flatMap(([id, { name, description, remarks }]) => [
    [`facility.room.${id}`, name],
    ...(description ? [[`facility.room.${id}.description`, description]] : []),
    ...(remarks?.lines ?? []).map((line, index) => [remarkKey(id, index), line]),
  ]),
);
