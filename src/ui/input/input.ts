import type { Direction } from "../../sim/core/geometry";
import type { CellPosition } from "../terminal";

export type { Direction };

export type InputAction =
  | { readonly type: "move"; readonly direction: Direction; readonly repeat?: boolean }
  | { readonly type: "confirm" }
  | { readonly type: "cancel" }
  | { readonly type: "wait"; readonly repeat?: boolean }
  | { readonly type: "openLog" }
  | { readonly type: "openHelp" }
  | { readonly type: "aimAttack" }
  | { readonly type: "aimShot" }
  | { readonly type: "cycleTarget"; readonly delta: -1 | 1 }
  | { readonly type: "reload" }
  | { readonly type: "openInventory" }
  | { readonly type: "pickUp" }
  | { readonly type: "dropItem" }
  | { readonly type: "splitStack" }
  | { readonly type: "changeFontSize"; readonly delta: -1 | 1 }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "devConsole" }
  | { readonly type: "devMetrics" }
  | {
      readonly type: "editText";
      readonly key: "backspace" | "delete" | "home" | "end" | "complete";
    }
  | { readonly type: "scrollText"; readonly delta: -1 | 1 }
  | { readonly type: "pointer"; readonly kind: "move" | "click"; readonly cell: CellPosition }
  | {
      readonly type: "pointer";
      readonly kind: "wheel";
      readonly cell: CellPosition;
      readonly delta: -1 | 1;
    }
  | { readonly type: "pointer"; readonly kind: "leave" };

export interface InputSource {
  subscribe(receive: (action: InputAction) => void, wantsText: () => boolean): () => void;
}

export interface Keystroke {
  readonly code: string;
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
}

export type KeyBinding = (event: Keystroke, wantsText: boolean) => InputAction | undefined;
