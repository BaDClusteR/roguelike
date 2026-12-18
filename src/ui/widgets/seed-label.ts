import type { Translator } from "../../i18n";
import type { InputAction } from "../input/input";
import type { Terminal } from "../terminal";
import type { Rect } from "./box";
import { contains, fill } from "./box";
import { print } from "./text";

export interface SeedCopying {
  copy(seed: string): Promise<unknown>;
  // Runs once after the delay and then repaints the screen. Returns a way to cancel it.
  schedule(milliseconds: number, run: () => void): () => void;
}

const SEED_WIDTH = 20;
const ANSWER_MS = 1600;

// A player may type a seed of any length; a click still copies all of it.
export function shortSeed(seed: string): string {
  const letters = [...seed];
  return letters.length > SEED_WIDTH ? `${letters.slice(0, SEED_WIDTH - 1).join("")}…` : seed;
}

/** The seed of a world in the quietest color. A click copies it and the label says so. */
export class SeedLabel {
  private area: Rect | undefined;
  private hovered = false;
  private answer: "copied" | "failed" | undefined;
  private cancel: (() => void) | undefined;

  constructor(
    private readonly text: Translator,
    private readonly repaint: () => void,
    private readonly copying?: SeedCopying,
  ) {}

  onAction(action: InputAction, seed: string): void {
    if (action.type !== "pointer" || !this.copying) {
      return;
    }
    this.hovered = action.kind !== "leave" && !!this.area && contains(this.area, action.cell);
    if (this.hovered && action.kind === "click") {
      this.copying.copy(seed).then(
        () => this.say("copied"),
        () => this.say("failed"),
      );
    }
  }

  stop(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.answer = undefined;
    this.hovered = false;
  }

  render(term: Terminal, x: number, y: number, key: string, seed: string, right = false): void {
    const label = this.answer
      ? this.text.t(`ui.seed.${this.answer}`)
      : this.text.t(key, { seed: shortSeed(seed) });
    const width = [...label].length;
    this.area = { x: right ? x - width + 1 : x, y, width, height: 1 };
    fill(term, this.area, "background");
    const color = this.answer === "copied" ? "ok" : this.answer ? "warn" : undefined;
    print(term, this.area.x, y, label, color ?? (this.hovered ? "text" : "faint"));
  }

  private say(answer: "copied" | "failed"): void {
    this.cancel?.();
    this.answer = answer;
    this.cancel = this.copying?.schedule(ANSWER_MS, () => {
      this.cancel = undefined;
      this.answer = undefined;
    });
    this.repaint();
  }
}
