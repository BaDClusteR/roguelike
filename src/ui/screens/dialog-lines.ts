import type { TextPart, Translator } from "../../i18n";
import type {
  DialogChoice,
  DialogInteraction,
  DialogLine,
  DialogNode,
  DialogTurn,
} from "../../sim/dialog/types";
import { attitude } from "../../sim/rules/relations";
import { reputation } from "../../sim/rules/reputation";
import { evaluateCondition, type ConditionContext } from "../../sim/script/conditions";
import type { Condition } from "../../sim/script/types";
import { scriptText } from "../script-text";
import type { ColorId } from "../terminal";
import { wrapText, wrapTextParts } from "../widgets/text";

interface Label {
  value: string;
  color: ColorId;
}

export function disposition(context: ConditionContext, text: Translator, name: string): Label {
  const {
    subject,
    speaker,
    content,
    state: { core, location },
  } = context;
  const combat = speaker?.combat;
  const relation =
    subject && speaker ? attitude(content, speaker, subject, core, location.entities) : "neutral";
  const afraid =
    combat?.morale === "flee" ||
    combat?.morale === "surrender" ||
    (combat?.fleeUntil ?? 0) > core.time;
  const wary =
    relation === "neutral" && speaker?.faction && reputation(core, speaker.faction) <= -10;
  const mood = afraid ? "afraid" : wary ? "wary" : relation;
  const colors = {
    neutral: "faint",
    friendly: "ok",
    hostile: "hostile",
    afraid: "warn",
    wary: "warn",
  } as const;
  return {
    value: text.t(`ui.dialog.${mood}`, { npc: { kind: "nounKey", key: name } }),
    color: colors[mood],
  };
}

function checks(
  condition: Condition | undefined,
  context: ConditionContext,
  text: Translator,
): Label[] {
  switch (condition?.type) {
    case "any":
      return checks(
        condition.of.find((child) => evaluateCondition(child, context)),
        context,
        text,
      );
    case "all":
      return condition.of.flatMap((child) => checks(child, context, text));
    case "psi":
    case "stat": {
      const psi = condition.type === "psi";
      const name = psi ? "ui.character.psi" : `attribute.${condition.stat}`;
      return [
        {
          value: text.t("ui.dialog.check", { name, minimum: condition.atLeast }),
          color: psi ? "psi" : "ok",
        },
      ];
    }
    case "hasItem": {
      const item = context.content.items?.[condition.item];
      if (!item) {
        return [];
      }
      const { count = 1 } = condition;
      return [
        {
          value:
            count > 1
              ? text.t("ui.dialog.items", { name: item.nameKey, count })
              : text.t(item.nameKey),
          color: item.tone === "psi" || item.glyph.fg === "psi" ? "psi" : "ok",
        },
      ];
    }
    case undefined:
    case "flag":
    case "not":
    case "npcAt":
    case "powered":
    case "questStage":
    case "questStatus":
    case "reputation":
    case "timeOfDay":
    case "weather":
      return [];
  }
}

function markers(choice: DialogChoice, context: ConditionContext, text: Translator): Label[] {
  const labels = checks(choice.if, context, text);
  const effects = choice.do ?? [];
  if (effects.some((effect) => effect.type === "openTrade")) {
    labels.push({ value: text.t("ui.dialog.trade"), color: "dim" });
  } else if (effects.some((effect) => effect.type === "openTransfer")) {
    labels.push({ value: text.t("ui.dialog.transfer"), color: "dim" });
  } else if (!choice.next && !effects.some((effect) => effect.type === "searchSurrendered")) {
    labels.push({ value: text.t("ui.dialog.leave"), color: "dim" });
  }
  return labels;
}

export function replyRows(
  choices: readonly DialogChoice[],
  context: ConditionContext,
  text: Translator,
  width: number,
) {
  return choices.flatMap((choice, index) => {
    const labels = markers(choice, context, text);
    const labelWidth = labels.reduce((sum, label) => sum + [...label.value].length + 2, 0);
    const prefix = `${index + 1}. `;
    const available = Math.max(1, width - prefix.length);
    const separate = labelWidth > available - 12 && labelWidth > 0;
    const lines = wrapText(
      scriptText(text, context.content, context.state, choice),
      separate ? available : available - labelWidth,
    );
    const rows = lines.map((line, i) => ({
      index,
      value: (i === 0 ? prefix : " ".repeat(prefix.length)) + line,
      labels: i === 0 && !separate ? labels : [],
      first: i === 0,
    }));
    if (separate) {
      for (const label of labels) {
        for (const value of wrapText(label.value, width)) {
          rows.push({ index, value: "", labels: [{ ...label, value }], first: false });
        }
      }
    }
    return rows;
  });
}

interface Row {
  speaker?: Label;
  line?: Label;
  parts?: TextPart[];
}

export function transcript(
  context: ConditionContext,
  text: Translator,
  interaction: DialogInteraction,
  node: DialogNode,
  nameKey: string,
  width: number,
) {
  const { content, state } = context;
  const name = text.t(nameKey).toUpperCase();
  const courier = text.t("creature.courier.name").toUpperCase();
  const indent = Math.min(
    Math.max([...name].length, [...courier].length) + 2,
    Math.floor(width / 3),
  );
  const rows: Row[] = [];
  function paragraph(line: DialogLine, color: ColorId, speaker?: Label) {
    if (rows.length) {
      rows.push({});
    }
    if (speaker && [...speaker.value].length + 1 > indent) {
      rows.push({ speaker });
      speaker = undefined;
    }
    for (const value of wrapText(scriptText(text, content, state, line), width - indent)) {
      rows.push({ speaker, line: { value, color } });
      speaker = undefined;
    }
  }
  function response(reply: DialogNode, active: boolean, items?: DialogTurn["handover"]) {
    paragraph(reply, active ? "hero" : "dim", { value: name, color: active ? "neutral" : "dim" });
    if (reply.action) {
      paragraph(reply.action, active ? "dim" : "faint");
    }
    if (reply.important) {
      paragraph(reply.important, active ? "tech" : "ok");
    }
    if (items) {
      const giver = { kind: "nounKey", key: nameKey } as const;
      const parts = text.parts("ui.dialog.handover", {
        giver,
        subject: giver,
        items: {
          kind: "nounList",
          keys: items.map(({ id }) => content.items?.[id]?.nameKey ?? id),
          counts: items.map(({ count }) => count),
        },
      });
      rows.push({});
      for (const line of wrapTextParts(parts, width - indent)) {
        rows.push(
          active
            ? { parts: line }
            : { line: { value: line.map((part) => part.text).join(""), color: "faint" } },
        );
      }
    }
  }
  const history = interaction.history ?? [];
  const nodes = content.dialogs?.[interaction.dialogId]?.nodes;
  for (const [index, turn] of history.entries()) {
    const past = nodes?.[turn.node];
    const choice = past?.choices.find((entry) => entry.id === turn.choice);
    if (past && choice) {
      response(past, false, history[index - 1]?.handover);
      paragraph(choice, "dim", { value: courier, color: "dim" });
    }
  }
  const activeStart = rows.length ? rows.length + 1 : 0;
  response(node, true, history.at(-1)?.handover);
  return { rows, activeStart, indent };
}
