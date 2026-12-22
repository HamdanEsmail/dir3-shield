import { isCalm } from "@/live/calm";

/** So much room is left between a part and the edge of the window. The stamp reaches over the edge of its strip. */
const GAP = 32;

/**
 * Scrolls no further than it takes to have a part of the page in sight; when it is taller than the window, its top
 * counts. `height` is what it will have when it has unfolded, `covered` what lies over the window's lower edge.
 */
export function bringIntoView(part: Element, { height, covered = 0 }: { height?: number; covered?: number } = {}) {
  const { top, height: now } = part.getBoundingClientRect();
  const bottom = top + (height ?? now);
  // The headline may lie over the upper edge.
  const above = document.querySelector("[data-stays]");
  const ceiling = GAP + (above && getComputedStyle(above).position === "sticky" ? above.getBoundingClientRect().height : 0);
  const floor = innerHeight - covered - GAP;

  const by = bottom > floor ? Math.min(bottom - floor, top - ceiling) : Math.min(0, top - ceiling);
  if (Math.abs(by) > 1) scrollBy({ top: by, behavior: isCalm() ? "instant" : "smooth" });
}
