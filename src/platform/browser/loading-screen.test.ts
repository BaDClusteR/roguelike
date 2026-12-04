import { afterEach, expect, it, vi } from "vitest";
import { rotateLoadingMessages } from "./loading-screen";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function message() {
  const cancel = vi.fn();
  const element = { textContent: "Загрузка…", animate: vi.fn(() => ({ cancel })) };
  return { element, cancel };
}

it("keeps the initial caption until a slow download starts fading it", () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  const { element, cancel } = message();
  const stop = rotateLoadingMessages(element, ["one", "two"], () => false);
  vi.advanceTimersByTime(2_999);
  expect(element.textContent).toBe("Загрузка…");
  expect(element.animate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(element.animate).toHaveBeenLastCalledWith([{ opacity: 1 }, { opacity: 0 }], {
    duration: 400,
    fill: "forwards",
  });
  vi.advanceTimersByTime(400);
  expect(element.textContent).toBe("one");
  expect(element.animate).toHaveBeenLastCalledWith([{ opacity: 0 }, { opacity: 1 }], 400);
  vi.advanceTimersByTime(12_000);
  expect(element.textContent).toBe("two");
  stop();
  expect(cancel).toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(element.textContent).toBe("two");
});

it("avoids motion when requested and has nothing to update after a fast load", () => {
  vi.useFakeTimers();
  const { element } = message();
  const fast = rotateLoadingMessages(element, ["phrase"], () => false);
  fast();
  vi.advanceTimersByTime(4_000);
  expect(element.textContent).toBe("Загрузка…");
  expect(element.animate).not.toHaveBeenCalled();

  const reduced = rotateLoadingMessages(element, ["phrase"], () => true);
  vi.advanceTimersByTime(3_000);
  expect(element.textContent).toBe("phrase");
  expect(element.animate).not.toHaveBeenCalled();
  reduced();
});
