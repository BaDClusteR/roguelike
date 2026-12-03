import type { InputAction, InputSource, KeyBinding } from "../../ui/input/input";
import type { CellPosition } from "../../ui/terminal";

export class BrowserInput implements InputSource {
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly resolveKey: KeyBinding,
    private readonly cellAt: (clientX: number, clientY: number) => CellPosition | undefined,
  ) {}

  subscribe(receive: (action: InputAction) => void, wantsText: () => boolean): () => void {
    const { canvas } = this;
    const listeners = new AbortController();
    const signal = listeners.signal;

    canvas.addEventListener(
      "keydown",
      (event) => {
        const textMode = wantsText();
        // WebKit can end IME composition just before the confirming Enter reaches keydown.
        if (
          event.defaultPrevented ||
          (textMode &&
            (event.code === "Enter" || event.code === "NumpadEnter") &&
            event.keyCode === 229)
        ) {
          return;
        }
        const action = this.resolveKey(event, textMode);
        if (!action) {
          return;
        }
        event.preventDefault();
        if (
          event.repeat &&
          (action.type === "openJournal" ||
            action.type === "switchPanel" ||
            action.type === "quickSave" ||
            action.type === "quickLoad" ||
            action.type === "selectNumber" ||
            action.type === "confirm" ||
            action.type === "commitTrade")
        ) {
          return;
        }
        if (event.repeat && (action.type === "move" || action.type === "wait")) {
          receive({ ...action, repeat: true });
        } else {
          receive(action);
        }
      },
      { signal },
    );

    let lastCell: CellPosition | undefined;
    let pressed: { id: number; cell: CellPosition } | undefined;
    let dragged = false;
    const leave = () => {
      if (!lastCell) {
        return;
      }
      lastCell = undefined;
      receive({ type: "pointer", kind: "leave" });
    };

    canvas.addEventListener(
      "pointerdown",
      (event) => {
        const cell = this.cellAt(event.clientX, event.clientY);
        if (event.button === 0 && event.isPrimary && cell) {
          pressed = { id: event.pointerId, cell };
          dragged = false;
          canvas.setPointerCapture(event.pointerId);
        }
      },
      { signal },
    );
    const release = (event: PointerEvent) => {
      if (pressed?.id === event.pointerId) {
        pressed = undefined;
      }
    };
    canvas.addEventListener("pointerup", release, { signal });
    canvas.addEventListener("lostpointercapture", release, { signal });
    canvas.addEventListener("pointercancel", release, { signal });
    canvas.addEventListener(
      "pointermove",
      (event) => {
        const cell = this.cellAt(event.clientX, event.clientY);
        if (!cell) {
          leave();
          return;
        }
        if (lastCell?.x === cell.x && lastCell?.y === cell.y) {
          return;
        }
        lastCell = cell;
        const from = pressed && pressed.id === event.pointerId ? pressed.cell : undefined;
        if (from && (from.x !== cell.x || from.y !== cell.y)) {
          dragged = true;
        }
        receive({
          type: "pointer",
          kind: "move",
          cell,
          ...(dragged && from ? { dragFrom: from } : {}),
        });
      },
      { signal },
    );

    canvas.addEventListener("pointerleave", leave, { signal });
    canvas.addEventListener(
      "click",
      (event) => {
        if (dragged) {
          dragged = false;
          return;
        }
        const cell = this.cellAt(event.clientX, event.clientY);
        if (cell) {
          receive({ type: "pointer", kind: "click", cell });
        }
      },
      { signal },
    );
    canvas.addEventListener(
      "wheel",
      (event) => {
        if (event.ctrlKey || event.deltaY === 0) {
          return;
        }
        const cell = this.cellAt(event.clientX, event.clientY);
        if (!cell) {
          return;
        }
        event.preventDefault();
        receive({ type: "pointer", kind: "wheel", cell, delta: event.deltaY > 0 ? 1 : -1 });
      },
      { signal, passive: false },
    );

    return () => listeners.abort();
  }
}
