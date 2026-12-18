/** A name in all the cases, the way the texts of the game need it. */
export interface Noun {
  readonly kind: "noun";
  readonly gender: "masculine" | "feminine" | "neuter";
  readonly animate: boolean;
  readonly forms: Readonly<Record<"nom" | "gen" | "dat" | "acc" | "ins" | "prep", string>>;
}

export function person(
  gender: Noun["gender"],
  nom: string,
  gen: string,
  dat: string,
  acc: string,
  ins: string,
  prep: string,
): Noun {
  return { kind: "noun", gender, animate: true, forms: { nom, gen, dat, acc, ins, prep } };
}

export function givenName(name: string, feminine: boolean): Noun {
  if (feminine || name === "Никита") {
    const soft = name.endsWith("я");
    const stem = name.slice(0, -1);
    const gender = feminine ? "feminine" : "masculine";
    const gen = soft || /[гкхжчшщ]$/u.test(stem) ? "и" : "ы";
    const prep = name.endsWith("ия") ? "и" : "е";
    return person(
      gender,
      name,
      stem + gen,
      stem + prep,
      stem + (soft ? "ю" : "у"),
      stem + (soft ? "ей" : "ой"),
      stem + prep,
    );
  }
  const soft = name.endsWith("й");
  const stem = soft ? name.slice(0, -1) : name;
  const gen = stem + (soft ? "я" : "а");
  return person(
    "masculine",
    name,
    gen,
    stem + (soft ? "ю" : "у"),
    gen,
    stem + (soft || /[гжш]$/u.test(stem) ? "ем" : "ом"),
    stem + (name.endsWith("ий") ? "и" : "е"),
  );
}

export function surname(name: string, feminine: boolean): Noun {
  if (name.endsWith("ых") || (feminine && name.endsWith("ян"))) {
    return person(feminine ? "feminine" : "masculine", name, name, name, name, name, name);
  }
  if (name.endsWith("ский")) {
    const stem = name.slice(0, -4);
    const gen = stem + "ского";
    return feminine
      ? person(
          "feminine",
          stem + "ская",
          stem + "ской",
          stem + "ской",
          stem + "скую",
          stem + "ской",
          stem + "ской",
        )
      : person("masculine", name, gen, stem + "скому", gen, stem + "ским", stem + "ском");
  }
  return feminine
    ? person("feminine", name + "а", name + "ой", name + "ой", name + "у", name + "ой", name + "ой")
    : person(
        "masculine",
        name,
        name + "а",
        name + "у",
        name + "а",
        name + (name.endsWith("ян") ? "ом" : "ым"),
        name + "е",
      );
}
