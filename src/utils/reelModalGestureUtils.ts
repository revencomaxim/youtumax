export interface SwipeStartDecisionInput {
  fromHandleOrHeader: boolean;
  bodyScrollTop: number;
  deltaX: number;
  deltaY: number;
}

/**
 * Engages vertical swipe-down minimization only when:
 * - Touch starts from the top drag handle or header bar and moves cleanly downward, OR
 * - Touch starts in the scroll body while scrollTop <= 0 and moves cleanly downward (deltaY > 6, deltaY > |deltaX| * 1.2).
 */
export function shouldEngageSwipeMinimize(input: SwipeStartDecisionInput): boolean {
  const { fromHandleOrHeader, bodyScrollTop, deltaX, deltaY } = input;
  if (deltaY <= 6) return false;
  if (deltaY <= Math.abs(deltaX) * 1.2) return false;
  if (fromHandleOrHeader) return true;
  return bodyScrollTop <= 0;
}

export function computeSwipeBackdropOpacity(dragOffsetY: number): number {
  if (!Number.isFinite(dragOffsetY) || dragOffsetY <= 0) return 1;
  const progress = Math.min(1, dragOffsetY / 320);
  return Math.max(0.25, Number((1 - progress * 0.75).toFixed(3)));
}

export function shouldCompleteSwipeMinimize(
  dragOffsetY: number,
  elapsedMs: number
): boolean {
  if (!Number.isFinite(dragOffsetY) || dragOffsetY <= 0) return false;
  if (dragOffsetY > 110) return true;
  const safeElapsed = Math.max(16, Number.isFinite(elapsedMs) ? elapsedMs : 16);
  const velocityPxPerMs = dragOffsetY / safeElapsed;
  return velocityPxPerMs > 0.55;
}
