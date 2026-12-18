import type { IncidentTopic } from "../../sim/world/incident";

/**
 * One exchange is written twice: the way friends talk and the way colleagues do.
 *
 * The game itself puts the name of the recipient in front and makes the first letter small.
 * For `{room}` set roomSource to "sender" in the first message or "shelter" in the reply.
 * The exchange is skipped if that room has no sign.
 */
export type Exchange = readonly [
  casual: string,
  casualReply: string,
  formal: string,
  formalReply: string,
];

export interface LetterTopic extends Omit<IncidentTopic, "variants"> {
  readonly subject: string;
  /** Saves remember the place of an exchange in the list: add new ones to the end. */
  readonly exchanges: readonly Exchange[];
}
