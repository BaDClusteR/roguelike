/**
 * Ordinary dreams: phrases over one and the same sky behind the eyelids. A phrase left alone for a
 * while turns into the one `under` it. A phrase without `under` never changes: that part was real.
 */
export interface DreamLine {
  readonly text: string;
  readonly under?: string;
  /** What is left of the phrase in the notebook in the morning. */
  readonly note?: string;
}

export interface Dream {
  /** The light behind the eyelids: of the night or of a home. */
  readonly palette: "cold" | "warm";
  readonly lines: readonly DreamLine[];
}

export const dreams = {
  cat: {
    palette: "cold",
    lines: [
      { text: "dream.cat.1", under: "dream.cat.1.under", note: "dream.cat.1.note" },
      { text: "dream.cat.2", under: "dream.cat.2.under" },
      { text: "dream.cat.3", under: "dream.cat.3.under", note: "dream.cat.3.note" },
      { text: "dream.cat.4", note: "dream.cat.4.note" },
      { text: "dream.cat.5", note: "dream.cat.5.note" },
    ],
  },
  kitchen: {
    palette: "warm",
    lines: [
      { text: "dream.kitchen.1", note: "dream.kitchen.1.note" },
      { text: "dream.kitchen.2", under: "dream.kitchen.2.under", note: "dream.kitchen.2.note" },
      { text: "dream.kitchen.3", under: "dream.kitchen.3.under", note: "dream.kitchen.3.note" },
      { text: "dream.kitchen.4", note: "dream.kitchen.4.note" },
      { text: "dream.kitchen.5", under: "dream.kitchen.5.under" },
      { text: "dream.kitchen.6", note: "dream.kitchen.6.note" },
    ],
  },
} as const satisfies Record<string, Dream>;

export const dreamTexts = {
  "dream.cat.1": "Кошка убегает от меня.",
  "dream.cat.1.under": "Кто-то убегает от меня.",
  "dream.cat.1.note": "кошка",
  "dream.cat.2": "Я бегу за ней,",
  "dream.cat.2.under": "Я бегу за ним,",
  "dream.cat.3": "а звёзды над головой в это время складываются в картину:",
  "dream.cat.3.under": "а лампы над головой в это время складываются в картину:",
  "dream.cat.3.note": "звёзды",
  "dream.cat.4": "9683.",
  "dream.cat.4.note": "9683 — чего?",
  "dream.cat.5": "Мне холодно и одиноко.",
  "dream.cat.5.note": "холодно",
  "dream.kitchen.1": "На кухне горит свет. Меня ждали.",
  "dream.kitchen.1.note": "свет",
  "dream.kitchen.2": "Кто-то ставит чайник и ни о чём не спрашивает.",
  "dream.kitchen.2.under": "Кто-то ставит чайник и зовёт меня по имени.",
  "dream.kitchen.2.note": "чайник",
  "dream.kitchen.3": "За окном снег, а подоконник тёплый.",
  "dream.kitchen.3.under": "За окном никого, а подоконник тёплый.",
  "dream.kitchen.3.note": "подоконник",
  "dream.kitchen.4": "Мне отрезают горбушку. Самую лучшую.",
  "dream.kitchen.4.note": "горбушка",
  "dream.kitchen.5": "Кошка спит у меня на коленях.",
  "dream.kitchen.5.under": "Кошка спит и никуда не убегает.",
  "dream.kitchen.6": "Можно никуда не идти.",
  "dream.kitchen.6.note": "дома",
} as const;

export const testDreams = { cold: dreams.cat, warm: dreams.kitchen } as const;
