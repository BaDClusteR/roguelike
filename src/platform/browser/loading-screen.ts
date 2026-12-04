const FIRST_PHRASE_MS = 3_000;
const PHRASE_INTERVAL_MS = 12_000;
const FADE_MS = 400;

interface LoadingCaption {
  textContent: string | null;
  animate(...args: Parameters<HTMLElement["animate"]>): Pick<Animation, "cancel">;
}

export function rotateLoadingMessages(
  element: LoadingCaption,
  phrases: readonly string[],
  reducedMotion: () => boolean,
): () => void {
  if (phrases.length === 0) {
    return () => {};
  }
  let previous = -1;
  let timer: ReturnType<typeof setTimeout>;
  let animation: Pick<Animation, "cancel"> | undefined;

  function replace(): void {
    animation?.cancel();
    const choices = phrases.length > 1 && previous >= 0 ? phrases.length - 1 : phrases.length;
    const choice = Math.floor(Math.random() * choices);
    previous = choices < phrases.length && choice >= previous ? choice + 1 : choice;
    element.textContent = phrases[previous]!;
    animation = reducedMotion()
      ? undefined
      : element.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
  }

  function rotate(): void {
    if (reducedMotion()) {
      replace();
      timer = setTimeout(rotate, PHRASE_INTERVAL_MS);
      return;
    }
    animation = element.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE_MS,
      fill: "forwards",
    });
    timer = setTimeout(() => {
      replace();
      timer = setTimeout(rotate, PHRASE_INTERVAL_MS - FADE_MS);
    }, FADE_MS);
  }

  timer = setTimeout(rotate, FIRST_PHRASE_MS);
  return () => {
    clearTimeout(timer);
    animation?.cancel();
  };
}
