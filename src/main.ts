import { start } from "./app/start";

const canvas = document.querySelector("canvas");
if (!canvas) {
  throw new Error("Missing game canvas.");
}

void start(canvas);
