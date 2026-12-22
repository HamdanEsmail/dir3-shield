import { look } from "@/design/look";

const { frame, sign } = look.mark.stopped;
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="${look.colour.ink}" d="${frame}"/><path stroke="${look.colour.paper}" stroke-width="2.6" d="${sign}"/></svg>`;

/** The sign in the browser's tab: the shape of the Stopped stamp, in ink. Red stays with the stamps. */
export const icons = `data:image/svg+xml,${encodeURIComponent(drawing)}`;
