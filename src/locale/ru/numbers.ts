import type { Gender, GramCase, Noun } from "../../i18n";

const units = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const teens = [
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать",
];
const tens = [
  "",
  "",
  "двадцать",
  "тридцать",
  "сорок",
  "пятьдесят",
  "шестьдесят",
  "семьдесят",
  "восемьдесят",
  "девяносто",
];
const hundreds = [
  "",
  "сто",
  "двести",
  "триста",
  "четыреста",
  "пятьсот",
  "шестьсот",
  "семьсот",
  "восемьсот",
  "девятьсот",
];

export function russianNumber(count: number, gender: Gender, accusativeAnimate = false): string {
  if (!Number.isInteger(count) || count < 1 || count > 999) {
    return String(count);
  }
  if (accusativeAnimate && (count === 2 || count === 3 || count === 4)) {
    return ["двух", "трёх", "четырёх"][count - 2]!;
  }
  const tail = count % 100;
  const one = tail % 10;
  const unit =
    one === 1
      ? gender === "feminine"
        ? accusativeAnimate
          ? "одну"
          : "одна"
        : gender === "neuter"
          ? "одно"
          : accusativeAnimate
            ? "одного"
            : "один"
      : one === 2 && gender === "feminine"
        ? "две"
        : units[one];
  return [
    hundreds[Math.floor(count / 100)],
    tail >= 10 && tail < 20
      ? teens[tail - 10]
      : [tens[Math.floor(tail / 10)], unit].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(" ");
}

const COUNT_IN_FIGURES = 5;

export function countedRussianNoun(noun: Noun, count: number, form: GramCase): string | undefined {
  if (!noun.plural || (form !== "nom" && form !== "acc")) {
    return;
  }
  if (count === 1) {
    return form === "acc" ? noun.forms.acc : undefined;
  }
  const animate = form === "acc" && noun.animate;
  const tail = count % 100;
  const unit = count % 10;
  const name =
    animate && count <= 4
      ? noun.plural.gen
      : (tail >= 11 && tail <= 14) || unit === 0 || unit >= 5
        ? noun.plural.gen
        : unit === 1
          ? noun.forms[form].toLowerCase()
          : (noun.plural.few ?? noun.forms.gen);
  // A few are counted in words; a pile is easier to weigh up in figures.
  return count >= COUNT_IN_FIGURES
    ? `${count} ${name}`
    : `${russianNumber(count, noun.gender, animate)} ${name}`;
}
