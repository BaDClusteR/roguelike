import type { StaffRef, TraceDocument } from "../world/traces";
import type { TradeInteraction } from "../trade/types";
import type { EntityId } from "../core/ids";
import type { Condition, Effect } from "../script/types";
import type { ItemTemplateId } from "../state/items";
import type { TerminalInteraction } from "../terminal/types";
import type { HackInteraction, KeypadInteraction } from "../security/types";

export type DialogId = `dialog.${string}`;

export interface DialogTurn {
  readonly node: string;
  readonly choice: string;
  readonly handover?: readonly { readonly id: ItemTemplateId; readonly count: number }[];
}

export interface DialogInteraction {
  readonly history?: readonly DialogTurn[];
  readonly kind: "dialog";
  readonly npcId: EntityId;
  readonly dialogId: DialogId;
  readonly nodeId: string;
}

export type Interaction =
  | DialogInteraction
  | { readonly kind: "readable"; readonly document: TraceDocument }
  | TradeInteraction
  | TerminalInteraction
  | KeypadInteraction
  | HackInteraction
  | { readonly kind: "transfer"; readonly npcId: EntityId; readonly pile?: true };

export type DialogParam =
  | { readonly kind: "hero" }
  | { readonly kind: "item"; readonly id: ItemTemplateId }
  | { readonly kind: "location"; readonly id: string }
  | { readonly kind: "code"; readonly key: string }
  | {
      readonly kind: "staff";
      readonly staff: StaffRef;
      readonly field: "name" | "job" | "address" | "vocative";
    }
  | { readonly kind: "room"; readonly role: string }
  | { readonly kind: "label"; readonly key: string }
  | { readonly kind: "literal"; readonly value: string };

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
  readonly action?: DialogLine;
  readonly important?: DialogLine;
  readonly choices: readonly DialogChoice[];
}

export interface DialogTemplate {
  readonly randomStart?: true;
  readonly starts: readonly { readonly node: string; readonly if?: Condition }[];
  readonly nodes: Readonly<Record<string, DialogNode>>;
}
