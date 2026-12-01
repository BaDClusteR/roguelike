import type { TradeInteraction } from "../trade/types";
import type { EntityId } from "../core/ids";
import type { Condition, Effect } from "../script/types";
import type { ItemTemplateId } from "../state/items";

export type DialogId = `dialog.${string}`;

export interface DialogInteraction {
  readonly kind: "dialog";
  readonly npcId: EntityId;
  readonly dialogId: DialogId;
  readonly nodeId: string;
}

export type Interaction = DialogInteraction | TradeInteraction;

export type DialogParam =
  | { readonly kind: "hero" }
  | { readonly kind: "item"; readonly id: ItemTemplateId }
  | { readonly kind: "location"; readonly id: string };

export interface DialogLine {
  readonly textKey: string;
  readonly params?: Readonly<Record<string, DialogParam>>;
}

export interface DialogChoice extends DialogLine {
  readonly id: string;
  readonly if?: Condition;
  readonly do?: readonly Effect[];
  readonly next?: string;
}

export interface DialogNode extends DialogLine {
  readonly choices: readonly DialogChoice[];
}

export interface DialogTemplate {
  readonly starts: readonly { readonly node: string; readonly if?: Condition }[];
  readonly nodes: Readonly<Record<string, DialogNode>>;
}
