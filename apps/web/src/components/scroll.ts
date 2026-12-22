import { isCalm } from "@/live/calm";

/**
 * So much room is left over a part, and under it: there the stamp reaches over the edge of its strip. A part that needs
 * less under it says so with its `scroll-margin-bottom`.
 */
const OVER = 12;
const UNDER = 32;

/**
 * Scrolls no further than it takes to have a part of the page in sight; when it is taller than the window, its top
 * counts. `height` is what it will have when it has unfolded, `covered` what lies over the window's lower edge.
 */
export function bringIntoView(part: Element, { height, covered = 0 }: { height?: number; covered?: number } = {}) {
  const { top, height: now } = part.getBoundingClientRect();
  const bottom = top + (height ?? now);
  // The headline may lie over the upper edge.
  const above = document.querySelector("[data-stays]");
  const stays = above !== null && getComputedStyle(above).position === "sticky";
  const most = top - OVER - (stays ? above.getBoundingClientRect().height : 0);
  const floor = innerHeight - covered - (parseFloat(getComputedStyle(part).scrollMarginBottom) || UNDER);

  let by = bottom > floor ? Math.min(bottom - floor, most) : Math.min(0, most);
  // One that does not stay is in sight or out of it, but never cut in two.
  const words = stays ? null : headline();
  if (words && by > words.top && by < words.bottom) by = Math.min(Math.ceil(words.bottom), most);
  if (Math.abs(by) > 1) scrollBy({ top: by, behavior: isCalm() ? "instant" : "smooth" });
}

/** Where the words of the headline stand. Its box may be higher. */
function headline(): DOMRect | null {
  const title = document.querySelector("h1");
  if (!title) return null;
  const words = document.createRange();
  words.selectNodeContents(title);
  return words.getBoundingClientRect();
}
