import { loadingText } from "./locale/ru/loading";
import { rotateLoadingMessages } from "./platform/browser/loading-screen";

const canvas = document.querySelector("canvas");
const screen = document.querySelector<HTMLElement>("[data-loading-screen]");
const message = screen?.querySelector<HTMLElement>("[data-loading-message]");
const error = screen?.querySelector<HTMLElement>("[data-loading-error]");
const retry = screen?.querySelector<HTMLButtonElement>("[data-loading-retry]");
if (!canvas || !screen || !message || !error || !retry) {
  throw new Error("Missing game startup markup.");
}

const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const stop = rotateLoadingMessages(message, loadingText.phrases, () => motion.matches);

void import("./app/start")
  .then(({ start }) => start(canvas))
  .then(() => new Promise<void>((painted) => requestAnimationFrame(() => painted())))
  .then(() => screen.remove())
  .catch((reason: unknown) => {
    console.error(reason);
    screen.querySelector("progress")?.remove();
    message.remove();
    error.textContent = loadingText.error;
    // A mistake in a conversation names its file and line: the author sees it right here.
    if (import.meta.env.DEV && reason instanceof Error) {
      error.append(document.createElement("br"), reason.message);
    }
    retry.textContent = loadingText.retry;
    retry.hidden = false;
    retry.addEventListener("click", () => location.reload());
    retry.focus();
  })
  .finally(stop);
