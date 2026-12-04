import { expect, it, vi } from "vitest";
import { createTranslator } from "../i18n";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createConsoleScreen } from "./console-screen";
import { ConsoleEditor } from "./console-editor";

it("edits Cyrillic and ASCII at the cursor", () => {
  const editor = new ConsoleEditor();
  editor.insert("tp 12ё 6");
  editor.move(-1);
  editor.move(-1);
  editor.edit("backspace");
  expect(editor.input).toBe("tp 12 6");
  editor.edit("home");
  editor.edit("delete");
  editor.insert("t");
  editor.edit("end");
  expect(editor.cursor).toBe(7);
  expect(editor.submit()).toBe("tp 12 6");
});

it("completes a command and restores the draft after browsing history", () => {
  const editor = new ConsoleEditor();
  editor.insert("he");
  expect(editor.complete(["help", "heal", "replay"])).toEqual(["help", "heal"]);
  editor.insert("l");
  expect(editor.complete(["help", "heal", "replay"])).toEqual(["help"]);
  expect(editor.input).toBe("help ");
  expect(editor.submit()).toBe("help");
  editor.insert("seed");
  expect(editor.submit()).toBe("seed");
  editor.insert("repl");
  editor.recall(-1);
  expect(editor.input).toBe("seed");
  editor.recall(-1);
  expect(editor.input).toBe("help");
  editor.recall(1);
  editor.recall(1);
  expect(editor.input).toBe("repl");
});

it("inserts a multiline paste at the cursor without running a command", () => {
  const stack = new ScreenStack(new MemoryTerminal(80, 25), (draw) => draw());
  const editor = new ConsoleEditor();
  const run = vi.fn(async () => {});
  stack.push(
    createConsoleScreen(stack, {
      text: createTranslator("ru", {}),
      editor,
      entries: () => [],
      channels: () => "",
      names: [],
      output: () => {},
      run,
      close: () => {},
    }),
  );
  expect(stack.wantsPaste).toBe(true);
  stack.handle({ type: "text", text: "tp  6" });
  stack.handle({ type: "editText", key: "home" });
  for (let i = 0; i < 3; i += 1) {
    stack.handle({ type: "move", direction: "east" });
  }
  stack.handle({ type: "paste", text: "12\r\n\t4" });
  expect(editor.input).toBe("tp 12 4 6");
  expect(run).not.toHaveBeenCalled();
  stack.handle({ type: "cancel" });
  expect(stack.wantsPaste).toBe(false);
});
