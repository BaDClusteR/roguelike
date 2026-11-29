import { expect, it, vi } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import type { Terminal } from "../terminal";
import { ScreenStack } from "./screen-stack";

function setupStack() {
  const term = new MemoryTerminal(8, 3);
  const frames: (() => void)[] = [];
  const schedule = vi.fn((callback: () => void) => frames.push(callback));
  const stack = new ScreenStack(term, schedule);
  const render = () => frames.shift()?.();
  return { term, stack, render, schedule };
}

it("renders through transparent screens and sends input only to the top", () => {
  const { term, stack, render } = setupStack();
  const lower = {
    onAction: vi.fn(),
    render: (term: Terminal) => term.put(1, 0, "L", "text"),
    onExit: vi.fn(),
  };
  const overlay = {
    transparent: true,
    acceptsText: true,
    onAction: vi.fn(),
    render: (term: Terminal) => term.put(3, 0, "O", "hero"),
    onExit: vi.fn(),
  };
  stack.push(lower);
  stack.push(overlay);
  expect(stack.wantsText).toBe(true);

  stack.handle({ type: "text", text: "x" });
  expect(overlay.onAction).toHaveBeenCalledExactlyOnceWith({ type: "text", text: "x" });
  expect(lower.onAction).not.toHaveBeenCalled();
  render();
  expect(term.toText()).toBe(" L O\n\n");

  stack.pop();
  expect(stack.wantsText).toBe(false);
  expect(overlay.onExit).toHaveBeenCalledOnce();
  expect(lower.onExit).not.toHaveBeenCalled();
  stack.handle({ type: "confirm" });
  expect(lower.onAction).toHaveBeenCalledExactlyOnceWith({ type: "confirm" });
  render();
  expect(term.toText()).toBe(" L\n\n");
});

it("coalesces stack changes, input and resize, and starts drawing at the topmost opaque screen", () => {
  const { term, stack, render, schedule } = setupStack();
  const hidden = { onAction: vi.fn(), render: vi.fn() };
  const prior = { onAction: vi.fn(), render: vi.fn(), onExit: vi.fn() };
  const replacement = { onAction: vi.fn(), render: vi.fn(), onEnter: vi.fn() };
  stack.push(hidden);
  stack.push(prior);
  stack.replace(replacement);
  term.resize(9, 4);
  stack.handle({ type: "confirm" });
  expect(schedule).toHaveBeenCalledOnce();
  expect(prior.onExit).toHaveBeenCalledOnce();
  expect(replacement.onEnter).toHaveBeenCalledOnce();
  render();

  expect(hidden.render).not.toHaveBeenCalled();
  expect(prior.render).not.toHaveBeenCalled();
  expect(replacement.render).toHaveBeenCalledExactlyOnceWith(term);
  term.resize(10, 5);
  expect(schedule).toHaveBeenCalledTimes(2);
  render();
  expect(replacement.render).toHaveBeenCalledTimes(2);
});
