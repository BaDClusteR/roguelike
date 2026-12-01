import type { PsiState } from "../state/effects";
import { hasPerk } from "./combat";

export function psiCost(
  content: Parameters<typeof hasPerk>[0],
  actor: Parameters<typeof hasPerk>[1],
  cost: number,
): number {
  return Math.max(1, cost - (hasPerk(content, actor, "efficientPsi") ? 2 : 0));
}

const RECOVERY_UNIT = 1000;

export function psiMaximum(intelligence: number): number {
  return Math.max(0, intelligence * 4);
}

export function recoverPsi(psi: PsiState, intelligence: number, elapsed: number): void {
  const maximum = psiMaximum(intelligence);
  if (psi.points >= maximum) {
    psi.points = maximum;
    psi.recovery = 0;
    return;
  }
  const rate = Math.max(0, intelligence);
  const gap = maximum - psi.points;
  const credit = psi.recovery + Math.min(elapsed * rate, gap * RECOVERY_UNIT);
  psi.points = Math.min(maximum, psi.points + Math.floor(credit / RECOVERY_UNIT));
  psi.recovery = psi.points === maximum ? 0 : credit % RECOVERY_UNIT;
}
