import type { StaffRef, TraceDocument } from "../world/traces";
import type { TradeInteraction } from "../trade/types";
import type { EntityId } from "../core/ids";
import type { Condition, Effect } from "../script/types";
import type { ItemTemplateId, ItemId } from "../state/items";
import type { TerminalInteraction } from "../terminal/types";
import type { HackInteraction, KeypadInteraction } from "../security/types";

export type DialogId = `dialog.${string}`;

export interface DialogTurn {
  readonly node: string;
  readonly choice: string;
  readonly lines?: readonly string[];
  readonly handover?: readonly { readonly id: ItemTemplateId; readonly count: number }[];
}

export interface DialogInteraction {
  readonly history?: readonly DialogTurn[];
  readonly kind: "dialog";
  /** The hero, when the voice comes from a device. */
  readonly npcId: EntityId;
  /** The walkie-talkie this conversation goes through. */
  readonly device?: ItemId;
  readonly dialogId: DialogId;
  readonly nodeId: string;
  // What was said and offered when the node ran. Its conditions are not checked again: the node
  // may have changed the very things it asks about. Absent in conversations from older saves.
  readonly lines?: readonly string[];
  readonly choices?: readonly string[];
}

export interface TransferInteraction {
  readonly kind: "transfer";
  readonly npcId: EntityId;
  readonly pile?: true;
  /** The cell of a pile being searched: it stays open, even emptied, till the courier leaves it. */
  readonly at?: { readonly x: number; readonly y: number };
}

export type Interaction =
  | DialogInteraction
  | {
      readonly kind: "readable";
      readonly document: TraceDocument;
      /** The search or the trade the hero was busy with: it goes on when the paper is put away. */
      readonly from?: TradeInteraction | TransferInteraction;
    }
  | TradeInteraction
  | TerminalInteraction
  | KeypadInteraction
  | HackInteraction
  | TransferInteraction;

export type DialogParam =
  | { readonly kind: "hero" }
  | { readonly kind: "item"; readonly id: ItemTemplateId }
  | { readonly kind: "location"; readonly id: string }
  | { readonly kind: "code"; readonly key: string; readonly place?: string }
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
  /** The place it leads to; `bye` ends the conversation. */
  readonly id: string;
  /** Why the reply is offered, for the marks next to it. */
  readonly if?: Condition;
  readonly next?: string;
  /** What happens right after the reply when nothing is said. */
  readonly leads?: "trade" | "transfer" | "away";
}

export interface DialogSpeech extends DialogLine {
  /** Unique within the conversation: the place and the number of the line in it. */
  readonly id: string;
  readonly as: "speech" | "action" | "note";
}

export type DialogStep =
  | (DialogSpeech & { readonly type: "line" })
  | (DialogChoice & { readonly type: "choice" })
  | { readonly type: "do"; readonly effect: Effect }
  | {
      readonly type: "if";
      readonly if: Condition;
      readonly then: readonly DialogStep[];
      readonly else?: readonly DialogStep[];
    }
  | { readonly type: "random"; readonly of: readonly DialogStep[] }
  | { readonly type: "goto"; readonly node: string }
  /** The other side waits for something to happen: no replies, and the conversation stays open. */
  | { readonly type: "wait" };

/** A conversation is a set of places. Entering one runs its steps from top to bottom. */
export interface DialogTemplate {
  readonly start: string;
  /** Places the talk is sent to from outside, by `jumpDialog` of a map or an object. */
  readonly entries?: readonly string[];
  readonly nodes: Readonly<Record<string, readonly DialogStep[]>>;
}
