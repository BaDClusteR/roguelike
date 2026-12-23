import type { Direction } from "../../sim/core/geometry";
import type { CellPosition, PointerCell } from "../terminal";

export type { Direction };

export type InputAction =
  | { readonly type: "panCamera"; readonly direction: Direction }
  | { readonly type: "move"; readonly direction: Direction; readonly repeat?: boolean }
  | { readonly type: "selectNumber"; readonly number: number }
  | { readonly type: "commitTrade" }
  | { readonly type: "openJournal" }
  | { readonly type: "openSites" }
  | { readonly type: "openMinimap" }
  | { readonly type: "inspect" }
  | { readonly type: "talk" }
  | { readonly type: "confirm" }
  | { readonly type: "cancel" }
  | { readonly type: "wait"; readonly repeat?: boolean }
  | { readonly type: "rest" }
  | { readonly type: "openRest" }
  | { readonly type: "toggleLight" }
  | { readonly type: "eat" }
  | { readonly type: "heal" }
  | { readonly type: "openLog" }
  | { readonly type: "switchPanel"; readonly back?: true }
  | { readonly type: "openHelp" }
  | { readonly type: "aimAttack" }
  | { readonly type: "aimDoor" }
  | { readonly type: "interact" }
  | { readonly type: "aimShot" }
  | { readonly type: "aimZone" }
  | { readonly type: "showWounds" }
  | { readonly type: "focusAttack" }
  | { readonly type: "showPerks" }
  | { readonly type: "showStatistics" }
  | { readonly type: "cycleTarget"; readonly delta: -1 | 1 }
  | { readonly type: "reload" }
  | { readonly type: "unload" }
  | { readonly type: "openInventory" }
  | { readonly type: "openPsi" }
  | { readonly type: "openCharacter" }
  | { readonly type: "quickSave" }
  | { readonly type: "quickLoad" }
  | { readonly type: "exportSave" }
  | { readonly type: "importSave" }
  | { readonly type: "pickUp" }
  | { readonly type: "useBelt" }
  | { readonly type: "takeRadio" }
  | { readonly type: "takeWalkie" }
  | { readonly type: "dropItem" }
  | { readonly type: "throwItem" }
  | { readonly type: "splitStack" }
  | { readonly type: "changeFontSize"; readonly delta: -1 | 1 }
  | { readonly type: "paste"; readonly text: string }
  | { readonly type: "text"; readonly text: string; readonly code?: string }
  | { readonly type: "devConsole" }
  | { readonly type: "devMetrics" }
  | { readonly type: "devCoordinates" }
  | {
      readonly type: "editText";
      readonly key: "backspace" | "delete" | "home" | "end" | "complete";
    }
  | { readonly type: "scrollText"; readonly delta: -1 | 1; readonly line?: true }
  | { readonly type: "shift"; readonly pressed: boolean }
  | {
      readonly type: "pointer";
      readonly kind: "move";
      readonly cell: PointerCell;
      readonly shift?: true;
      readonly dragFrom?: CellPosition;
      readonly dragStart?: true;
    }
  | {
      readonly type: "pointer";
      readonly kind: "click";
      readonly cell: PointerCell;
      readonly shift?: true;
      readonly doubleClick?: true;
    }
  | {
      readonly type: "pointer";
      readonly kind: "wheel";
      readonly cell: PointerCell;
      readonly delta: -1 | 1;
    }
  | { readonly type: "pointer"; readonly kind: "leave" };

export interface InputSource {
  subscribe(
    receive: (action: InputAction) => void,
    wantsText: () => boolean,
    wantsPaste?: () => boolean,
    nativePanRepeat?: () => boolean,
  ): () => void;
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
