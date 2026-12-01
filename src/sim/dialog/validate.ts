import { isScriptKey } from "../script/types";
import { scriptValidator } from "../script/validate";
import type { ContentRegistry } from "../templates";
import type { DialogLine } from "./types";

export function validateDialogs(
  content: ContentRegistry,
  keyExists?: (key: string) => boolean,
): string[] {
  const warnings: string[] = [];
  for (const creature of Object.values(content.creatures)) {
    if (creature?.talker && !content.dialogs?.[creature.talker]) {
      throw new Error(`Unknown dialogue ${creature.talker} for ${creature.id}.`);
    }
  }
  for (const [id, dialog] of Object.entries(content.dialogs ?? {})) {
    function require(test: unknown, detail: string): asserts test {
      if (!test) {
        throw new Error(`Invalid dialogue ${id}: ${detail}.`);
      }
    }
    require(dialog && isScriptKey(id) && id.startsWith("dialog."), "invalid template");
    const validate = scriptValidator(content, id, keyExists);
    function line(line: DialogLine) {
      validate.message(line.textKey, "dialogue");
      for (const [name, param] of Object.entries(line.params ?? {})) {
        require(isScriptKey(name), `invalid parameter ${name}`);
        switch (param.kind) {
          case "hero": {
            break;
          }
          case "item": {
            const item = content.items?.[param.id];
            require(item, `unknown item ${param.id}`);
            validate.message(item.nameKey, "item name");
            break;
          }
          case "location": {
            validate.message(`${param.id}.name`, "location");
            break;
          }
          default: {
            throw new Error(`Invalid parameter ${name} in dialogue ${id}.`);
          }
        }
      }
    }
    const nodes = Object.keys(dialog.nodes);
    require(dialog.starts.length &&
      dialog.starts.some((start) => !start.if), "missing unconditional start");
    for (const [index, start] of dialog.starts.entries()) {
      require(Object.hasOwn(dialog.nodes, start.node), `unknown start node ${start.node}`);
      require(start.if || index === dialog.starts.length - 1, "start appears after its fallback");
      if (start.if) {
        validate.condition(start.if);
      }
    }
    for (const [name, node] of Object.entries(dialog.nodes)) {
      require(isScriptKey(name), `invalid node ${name}`);
      line(node);
      const ids = new Set<string>();
      for (const choice of node.choices) {
        require(isScriptKey(choice.id) &&
          !ids.has(choice.id), `invalid or duplicate choice ${choice.id}`);
        ids.add(choice.id);
        line(choice);
        require(choice.next === undefined ||
          Object.hasOwn(dialog.nodes, choice.next), `unknown node ${choice.next}`);
        validate.script({ if: choice.if, do: choice.do ?? [] });
      }
    }
    const reachable = new Set<string>();
    const pending = dialog.starts.map(({ node }) => node);
    while (pending.length) {
      const node = pending.pop()!;
      if (!reachable.has(node)) {
        reachable.add(node);
        for (const { next } of dialog.nodes[node]!.choices) {
          if (next) {
            pending.push(next);
          }
        }
      }
    }
    const exits = new Set<string>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const name of nodes) {
        if (
          !exits.has(name) &&
          dialog.nodes[name]!.choices.some(
            ({ if: condition, next }) => !condition && (!next || exits.has(next)),
          )
        ) {
          exits.add(name);
          changed = true;
        }
      }
    }
    for (const name of nodes) {
      require(reachable.has(name), `unreachable node ${name}`);
      if (!exits.has(name)) {
        warnings.push(`${id}.${name} has no unconditional path out.`);
      }
    }
  }
  return warnings;
}
