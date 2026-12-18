import type { Direction, InputAction, InputSource, KeyBinding } from "../../ui/input/input";
import type { CellPosition, PointerCell } from "../../ui/terminal";

const MOVEMENT_REPEAT_MS = 185;

export class BrowserInput implements InputSource {
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly resolveKey: KeyBinding,
    private readonly cellAt: (clientX: number, clientY: number) => PointerCell | undefined,
    private readonly onArrow?: (direction: Direction, pressed: boolean) => void,
    private readonly onPress?: (cell?: CellPosition) => void,
  ) {}

  subscribe(
    receive: (action: InputAction) => void,
    wantsText: () => boolean,
    wantsPaste: () => boolean = () => false,
    nativePanRepeat: () => boolean = () => false,
  ): () => void {
    const { canvas } = this;
    const listeners = new AbortController();
    const signal = listeners.signal;
    const arrows = new Map<string, Direction>();
    const releaseArrow = (code: string) => {
      const direction = arrows.get(code);
      if (direction) {
        arrows.delete(code);
        this.onArrow?.(direction, false);
      }
    };
    let shift = false;
    let movement: { code: string; timer: ReturnType<typeof setInterval> } | undefined;
    const stopMovement = () => {
      if (movement) {
        clearInterval(movement.timer);
        movement = undefined;
      }
    };
    const setShift = (pressed: boolean) => {
      if (pressed !== shift) {
        shift = pressed;
        receive({ type: "shift", pressed });
      }
    };

    canvas.addEventListener(
      "keydown",
      (event) => {
        setShift(event.shiftKey === true);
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
          this.onArrow &&
          !event.repeat &&
          event.code.startsWith("Arrow") &&
          (action.type === "move" || action.type === "panCamera")
        ) {
          arrows.set(event.code, action.direction);
          this.onArrow(action.direction, true);
        }
        if (action.type === "panCamera" && nativePanRepeat()) {
          stopMovement();
          receive(action);
          return;
        }
        if (action.type === "move" || action.type === "panCamera") {
          if (!event.repeat) {
            stopMovement();
            receive(action);
            movement = {
              code: event.code,
              timer: setInterval(() => {
                if (action.type === "move") {
                  receive({ ...action, repeat: true });
                } else if (nativePanRepeat()) {
                  stopMovement();
                } else {
                  receive(action);
                }
              }, MOVEMENT_REPEAT_MS),
            };
          }
          return;
        }
        if (
          event.repeat &&
          (action.type === "openJournal" ||
            action.type === "openSites" ||
            action.type === "openMinimap" ||
            action.type === "switchPanel" ||
            action.type === "quickSave" ||
            action.type === "quickLoad" ||
            action.type === "selectNumber" ||
            action.type === "confirm" ||
            action.type === "reload" ||
            action.type === "aimShot" ||
            action.type === "commitTrade")
        ) {
          return;
        }
        if (event.repeat && action.type === "wait") {
          receive({ ...action, repeat: true });
        } else {
          receive(action);
        }
      },
      { signal },
    );
    canvas.addEventListener(
      "keyup",
      (event) => {
        releaseArrow(event.code);
        if (movement?.code === event.code) {
          stopMovement();
        }
        setShift(event.shiftKey === true);
      },
      { signal },
    );
    canvas.addEventListener(
      "blur",
      () => {
        stopMovement();
        arrows.forEach((_, code) => releaseArrow(code));
        setShift(false);
      },
      { signal },
    );
    canvas.addEventListener(
      "paste",
      (event) => {
        if (!wantsPaste() || event.defaultPrevented) {
          return;
        }
        const text = event.clipboardData?.getData("text/plain");
        if (text) {
          event.preventDefault();
          receive({ type: "paste", text });
        }
      },
      { signal },
    );

    let lastCell: PointerCell | undefined;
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
          this.onPress?.(cell);
        }
      },
      { signal },
    );
    const release = (event: PointerEvent) => {
      if (pressed?.id === event.pointerId) {
        pressed = undefined;
        this.onPress?.();
      }
    };
    canvas.addEventListener("pointerup", release, { signal });
    canvas.addEventListener("lostpointercapture", release, { signal });
    canvas.addEventListener("pointercancel", release, { signal });
    canvas.addEventListener(
      "pointermove",
      (event) => {
        setShift(event.shiftKey === true);
        const cell = this.cellAt(event.clientX, event.clientY);
        if (!cell) {
          leave();
          return;
        }
        if (
          lastCell?.x === cell.x &&
          lastCell.y === cell.y &&
          lastCell.lowerHalf === cell.lowerHalf
        ) {
          return;
        }
        lastCell = cell;
        const from = pressed && pressed.id === event.pointerId ? pressed.cell : undefined;
        const dragStart = !dragged && from && (from.x !== cell.x || from.y !== cell.y);
        if (from && (from.x !== cell.x || from.y !== cell.y)) {
          dragged = true;
        }
        receive({
          type: "pointer",
          kind: "move",
          cell,
          ...(shift ? { shift: true } : {}),
          ...(dragged && from ? { dragFrom: from } : {}),
          ...(dragStart ? { dragStart: true } : {}),
        });
      },
      { signal },
    );

    canvas.addEventListener("pointerleave", leave, { signal });
    canvas.addEventListener(
      "click",
      (event) => {
        setShift(event.shiftKey === true);
        if (dragged) {
          dragged = false;
          return;
        }
        const cell = this.cellAt(event.clientX, event.clientY);
        if (cell) {
          receive({
            type: "pointer",
            kind: "click",
            cell,
            ...(shift ? { shift: true } : {}),
            ...(event.detail === 2 ? { doubleClick: true } : {}),
          });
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
        const viewport = canvas.ownerDocument?.documentElement;
        const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
        if (
          viewport &&
          (horizontal
            ? canvas.clientWidth > viewport.clientWidth
            : canvas.clientHeight > viewport.clientHeight)
        ) {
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

    return () => {
      stopMovement();
      listeners.abort();
    };
  }
}
