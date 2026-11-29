import { expect, it } from "vitest";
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
