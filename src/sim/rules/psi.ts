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
const RECOVERY_PRECISION = 100;

export function psiMaximum(intelligence: number): number {
  return Math.max(0, intelligence * 4);
}

export function recoverPsi(
  psi: PsiState,
  intelligence: number,
  elapsed: number,
  percent = 100,
): void {
  const maximum = psiMaximum(intelligence);
  if (psi.points >= maximum) {
    psi.points = maximum;
    psi.recovery = 0;
    delete psi.recoveryFraction;
    return;
  }
  const rate = Math.max(0, intelligence * percent);
  const gap = maximum - psi.points;
  const pointCost = RECOVERY_UNIT * RECOVERY_PRECISION;
  const credit =
    psi.recovery * RECOVERY_PRECISION +
    (psi.recoveryFraction ?? 0) +
    Math.min(elapsed * rate, gap * pointCost);
  psi.points = Math.min(maximum, psi.points + Math.floor(credit / pointCost));
  const remaining = psi.points === maximum ? 0 : credit % pointCost;
  psi.recovery = Math.floor(remaining / RECOVERY_PRECISION);
  const fraction = remaining % RECOVERY_PRECISION;
  if (fraction) {
    psi.recoveryFraction = fraction;
  } else {
    delete psi.recoveryFraction;
  }
}
