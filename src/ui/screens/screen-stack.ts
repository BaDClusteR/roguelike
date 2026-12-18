import type { Direction, InputAction } from "../input/input";
import type { CellPosition, CrtMode, Terminal } from "../terminal";

export interface Screen {
  readonly transparent?: boolean;
  readonly acceptsText?: boolean;
  readonly acceptsPaste?: boolean;
  readonly acceptsTab?: boolean;
  readonly nativePanRepeat?: boolean;
  readonly crt?: CrtMode;
  onAction(action: InputAction): void;
  onArrow?(direction: Direction, pressed: boolean): void;
  // The cell where the main pointer button went down, or nothing once it is released.
  onPress?(cell?: CellPosition): void;
  render(term: Terminal): void;
  onEnter?(): void;
  onCover?(): void;
  onReveal?(): void;
  onExit?(): void;
}

export interface FrameHooks {
  readonly measure?: () => (() => void) | undefined;
  readonly drawOverlay?: (term: Terminal) => void;
}

export class ScreenStack {
  private readonly screens: Screen[] = [];
  private framePending = false;

  constructor(
    private readonly terminal: Terminal,
    private readonly scheduleFrame: (render: () => void) => void,
    private readonly hooks?: FrameHooks,
  ) {
    terminal.onResize(() => this.requestRender());
  }

  get wantsPaste(): boolean {
    return this.screens.at(-1)?.acceptsPaste ?? false;
  }

  get wantsText(): boolean {
    return this.screens.at(-1)?.acceptsText ?? false;
  }

  get wantsTab(): boolean {
    return this.screens.at(-1)?.acceptsTab ?? false;
  }

  get nativePanRepeat(): boolean {
    return this.screens.at(-1)?.nativePanRepeat ?? false;
  }

  get showsCrt(): CrtMode {
    return this.screens.at(-1)?.crt ?? false;
  }

  isTop(screen: Screen): boolean {
    return this.screens.at(-1) === screen;
  }

  push(screen: Screen): void {
    this.screens.at(-1)?.onCover?.();
    this.screens.push(screen);
    screen.onEnter?.();
    this.requestRender();
  }

  pop(): void {
    const screen = this.screens.pop();
    if (!screen) {
      return;
    }
    screen.onExit?.();
    this.screens.at(-1)?.onReveal?.();
    this.requestRender();
  }

  replace(screen: Screen): void {
    this.screens.pop()?.onExit?.();
    this.push(screen);
  }

  reset(screen: Screen): void {
    while (this.screens.length) {
      this.screens.pop()?.onExit?.();
    }
    this.push(screen);
  }

  setArrow(direction: Direction, pressed: boolean): void {
    const top = this.screens.at(-1);
    if (top?.onArrow) {
      top.onArrow(direction, pressed);
      this.requestRender();
    }
  }

  setPress(cell?: CellPosition): void {
    const top = this.screens.at(-1);
    if (top?.onPress) {
      top.onPress(cell);
      this.requestRender();
    }
  }

  handle(action: InputAction): void {
    this.screens.at(-1)?.onAction(action);
    this.requestRender();
  }

  requestRender(): void {
    if (this.framePending) {
      return;
    }

    this.framePending = true;
    this.scheduleFrame(() => {
      this.framePending = false;
      const done = this.hooks?.measure?.();
      try {
        this.terminal.clear();

        let first = this.screens.length - 1;
        while (first > 0 && this.screens[first]?.transparent) {
          first -= 1;
        }
        for (const screen of this.screens.slice(Math.max(0, first))) {
          screen.render(this.terminal);
        }
        this.hooks?.drawOverlay?.(this.terminal);
        this.terminal.flush();
      } finally {
        done?.();
      }
    });
  }
}
