import type { IncidentContent } from "../../sim/world/incident";
import { raiderNicknames, staffPatronymics } from "../names";
import { emergency } from "./emergency";
import { everyday } from "./everyday";
import { letterTexts } from "./ru";
import type { LetterTopic } from "./types";

const rules = (topics: readonly LetterTopic[]) =>
  topics.map(({ subject: _subject, exchanges, ...rule }) => ({
    ...rule,
    variants: exchanges.length,
  }));

/** The correspondence of the facilities: who writes, what about and which terminals keep it. */
export const incidentContent = {
  raiders: { names: raiderNicknames, remains: "creature.bandit" },
  serviceRoles: ["ventilation", "generator", "storage"],
  patronymics: staffPatronymics,
  everyday: rules(everyday),
  emergency: rules(emergency),
  aid: "item.medkit",
  workstations: [
    {
      terminal: "terminal.incidentEngineering",
      roles: ["switchboard", "generator"],
      zone: "technical",
      job: "trace.shift.support.electrical",
      subject: "incident.engineering.subject",
      records: ["incident.engineering.0", "incident.engineering.1", "incident.engineering.2"],
      reports: true,
    },
    {
      terminal: "terminal.incidentMedical",
      roles: ["infirmary"],
      job: "trace.shift.job.medic",
      subject: "incident.medical.subject",
      records: ["incident.medical.0", "incident.medical.1", "incident.medical.2"],
    },
    {
      terminal: "terminal.incidentStock",
      roles: ["storage"],
      zone: "technical",
      job: "trace.shift.support.maintenance",
      subject: "incident.stock.subject",
      records: ["incident.stock.0", "incident.stock.1", "incident.stock.2"],
    },
  ],
} as const satisfies IncidentContent;

function topicTexts({ id, exchanges, personnel, private: secret }: LetterTopic) {
  return exchanges.flatMap(([casual, casualReply, formal, formalReply], index) => {
    const base = `incident.topic.${id}.${index}`;
    const prefix = personnel ? "В отдел кадров. " : "{recipient}, ";
    const address = (line: string) => line.charAt(0).toLowerCase() + line.slice(1);
    const first = (line: string) => prefix + address(line);
    const reply = (line: string) => "{recipient}, " + address(line);
    return [
      [`${base}.friends.first`, first(casual)],
      [`${base}.friends.reply`, reply(casualReply)],
      [`${base}.colleagues.first`, first(formal)],
      [`${base}.colleagues.reply`, reply(formalReply)],
      [
        `${base}.supervision.first`,
        secret || personnel ? first(formal) : prefix + "по смене. " + formal,
      ],
      [`${base}.supervision.reply`, reply(formalReply)],
    ];
  });
}

const topics = [...everyday, ...emergency];
export const correspondenceTexts: Readonly<Record<string, string>> = {
  ...letterTexts,
  ...Object.fromEntries(topics.map(({ id, subject }) => [`incident.subject.${id}`, subject])),
  ...Object.fromEntries(topics.flatMap(topicTexts)),
};
