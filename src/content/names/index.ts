import { givenName, surname } from "./declension";
import { dutyNouns } from "./duty";
import { raiderNames } from "./raiders";
import { men, patronymics, surnames, women } from "./staff";

export { dutyNames } from "./duty";

const genders = ["m", "f"] as const;
const given = { m: men, f: women };
const keys = (prefix: string, words: readonly unknown[]) =>
  words.map((_, index) => `${prefix}.${index}`);

export const staffNames = genders.map((gender) => ({
  first: keys(`trace.shift.first.${gender}`, given[gender]),
  last: keys(`trace.shift.last.${gender}`, surnames),
}));
export const staffPatronymics = genders.map((gender) =>
  keys(`incident.patronymic.${gender}`, patronymics[gender]),
);
export const raiderNicknames = keys("incident.raiders.name", raiderNames);

export const nameNouns = {
  ...Object.fromEntries(
    genders.flatMap((gender) => [
      ...given[gender].map(([name], index) => [
        `trace.shift.first.${gender}.${index}`,
        givenName(name, gender === "f"),
      ]),
      ...surnames.map((name, index) => [
        `trace.shift.last.${gender}.${index}`,
        surname(name, gender === "f"),
      ]),
    ]),
  ),
  ...dutyNouns,
};

export const nameTexts: Readonly<Record<string, string>> = Object.fromEntries([
  ...raiderNames.map((name, index) => [`incident.raiders.name.${index}`, name]),
  ...genders.flatMap((gender) => [
    ...given[gender].flatMap(([, short, call = short], index) => [
      [`incident.name.${gender}.${index}.short`, short],
      [`incident.name.${gender}.${index}.vocative`, call],
    ]),
    ...patronymics[gender].map((name, index) => [`incident.patronymic.${gender}.${index}`, name]),
  ]),
]);
