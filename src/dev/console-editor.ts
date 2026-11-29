export class ConsoleEditor {
  private chars: string[] = [];
  private readonly history: string[] = [];
  private historyIndex = 0;
  private draft = "";
  cursor = 0;

  get input(): string {
    return this.chars.join("");
  }

  insert(text: string): void {
    const chars = [...text];
    this.chars.splice(this.cursor, 0, ...chars);
    this.cursor += chars.length;
  }

  move(delta: -1 | 1): void {
    this.cursor = Math.max(0, Math.min(this.chars.length, this.cursor + delta));
  }

  edit(key: "backspace" | "delete" | "home" | "end"): void {
    switch (key) {
      case "backspace": {
        if (this.cursor > 0) {
          this.cursor -= 1;
          this.chars.splice(this.cursor, 1);
        }
        break;
      }
      case "delete": {
        this.chars.splice(this.cursor, 1);
        break;
      }
      case "home": {
        this.cursor = 0;
        break;
      }
      case "end": {
        this.cursor = this.chars.length;
        break;
      }
    }
  }

  recall(delta: -1 | 1): void {
    const next = Math.max(0, Math.min(this.history.length, this.historyIndex + delta));
    if (next === this.historyIndex) {
      return;
    }
    if (this.historyIndex === this.history.length) {
      this.draft = this.input;
    }
    this.historyIndex = next;
    this.replace(this.history[next] ?? this.draft);
  }

  submit(): string | undefined {
    const line = this.input.trim();
    if (!line) {
      return;
    }
    if (line !== this.history.at(-1)) {
      this.history.push(line);
      if (this.history.length > 100) {
        this.history.shift();
      }
    }
    this.historyIndex = this.history.length;
    this.draft = "";
    this.replace("");
    return line;
  }

  complete(names: readonly string[]): readonly string[] {
    if (/\s/u.test(this.input)) {
      return [];
    }
    const prefix = this.chars.slice(0, this.cursor).join("");
    const matches = names.filter((name) => name.startsWith(prefix));
    const match = matches[0];
    if (matches.length === 1 && match) {
      this.replace(`${match} `);
    }
    return matches;
  }

  private replace(text: string): void {
    this.chars = [...text];
    this.cursor = this.chars.length;
  }
}
