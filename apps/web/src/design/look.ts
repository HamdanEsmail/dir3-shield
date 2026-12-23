// Look A, "Inspection desk". This is the only file with colours, font roles, radii, durations, stamp shapes and
// marks. The layout puts all of it on <html> as CSS variables, so another look replaces this file and
// nothing else. The fonts themselves are loaded in app/fonts.ts.

import type { Locale } from "@/strings";

export type StampState = "cleared" | "held" | "stopped";
export type MarkState = StampState | "unread" | "checking" | "declined";

export const look: {
  colour: Record<"desk" | "paper" | "ink" | "soft" | "line" | "stop" | "stopTint" | "second" | "lamp" | "lampRim", string>;
  /** The lines of the security paper change colour along the sheet, as in a passport. */
  paperLines: { colour: string; at: string }[];
  font: Record<"stamp" | "interface" | "letter", string>;
  /** `gap` is added to the word space, `less` is taken off every size. */
  heading: Record<Locale, { font: string; gap: string; less: string }>;
  /** The name in Arabic. `em` is the size of type that the drawing belongs to; its baseline is at 0. */
  word: { box: [x: number, y: number, width: number, height: number]; em: number; path: string };
  radius: Record<"tag" | "control" | "pill", string>;
  /** In milliseconds. With reduced motion there is none. */
  motion: Record<"strip" | "rest" | "bar" | "stamp" | "slip" | "trip" | "lamp" | "glance", number>;
  stamp: Record<StampState, { box: [300, 190]; path: string }>;
  /** Small signs beside a word, in a 20 by 20 box. They repeat the shapes of the stamps. */
  mark: Record<MarkState, { frame: string; sign: string; solid: boolean }>;
} = {
  colour: {
    desk: "#D8E1E2",
    paper: "#FCFDFD",
    ink: "#17274B",
    soft: "#465472",
    line: "#C3CED4",
    /** For Stopped, and for nothing else. */
    stop: "#C4122F",
    stopTint: "#FBE9EA",
    second: "#3E7C86",
    /** The light of the inspection lamp, in the middle and at its edge. Words in the colour of the paper are easy to read on it. */
    lamp: "#6C5CE0",
    lampRim: "#4B3DB0",
  },
  paperLines: [
    { colour: "#5DA7A6", at: "0%" },
    { colour: "#7C9BC4", at: "38%" },
    { colour: "#C98BA4", at: "70%" },
    { colour: "#B9A766", at: "100%" },
  ],
  font: {
    stamp: "var(--font-reem-kufi), sans-serif",
    interface: "var(--font-plex-sans-arabic), sans-serif",
    /** Everything an outsider wrote. */
    letter: "var(--font-markazi-text), serif",
  },
  heading: {
    // Reem Kufi's own word space is so narrow that words run together.
    en: { font: "var(--font-reem-kufi), sans-serif", gap: "0.12em", less: "0px" },
    // In Reem Kufi a د has the body of a ك: الرد, "the reply", reads like الرك. So it writes no Arabic but the stamps'.
    ar: { font: "var(--font-plex-sans-arabic), sans-serif", gap: "0em", less: "2px" },
  },
  // Reem Kufi with one letter drawn anew: the د is an open angle, as readers know it. And the ر is moved
  // away from the ع, for in the font their tails run into each other.
  word: {
    box: [0, -93, 263, 134],
    em: 190,
    path: "M22.7 38Q14.6 35.3 8.4 28.5Q2.2 21.7 2.2 11.2Q2.2 4.2 4.4-0.6Q6.5-5.4 9.7-9.4Q4-14.5 2-21.1Q0-27.7 1.2-34.4Q2.4-41.2 6.2-46.8Q9.9-52.5 15.8-56Q21.7-59.5 29-59.5Q34.9-59.5 39.4-56.9Q43.8-54.2 46.8-50.3Q49.7-46.4 50.7-42.6Q46.1-46.2 41.6-47.6Q37.1-49 33.4-48.3Q29.6-47.8 26.8-44.5Q23.9-41.2 23.9-37.5Q23.9-33.8 26.2-30.7Q28.4-27.7 32.5-25.9Q36.5-24.1 42-24.1L63.4-24.1L52 0L38.8 0Q36.5 0 33.2 1.6Q30 3.1 27.6 6.1Q25.3 9.1 25.3 13.7Q25.3 19.8 28.6 23.5Q32 27.2 37.2 28.8Q42.4 30.4 48.4 30.6Q54.4 30.8 59.9 30Q65.5 29.3 69.1 27.9Q65.9 31.9 60.3 34.6Q54.7 37.2 48 38.6Q41.4 39.9 34.8 39.8Q28.2 39.7 22.7 38ZM73 28.5Q82.2 31 88.1 30.5Q94 30 97.3 27.3Q100.6 24.6 101.9 20.6Q103.1 16.5 103.1 12L103.1-56.8L127.2-62.1L127.2 11.4Q127.2 21.5 122.9 27.8Q118.6 34.2 111.8 37.1Q104.9 40.1 97.4 39.9Q89.9 39.7 83.4 36.8Q76.8 33.8 73 28.5ZM140.5 0L154.9-24.1L223.1-24.1Q230-24.1 226.5-29.8L197.5-79.4L220.6-92.3L255.8-31.9Q262.1-21.3 262.1-11.4L262.1-4.4Q262.1 0 254.5 0Z",
  },
  radius: { tag: "2px", control: "4px", pill: "22px" },
  motion: {
    /** The hidden line grows out of its place. */
    strip: 600,
    /** It lies there alone before its meaning comes up. */
    rest: 2000,
    /** A bar slides over what is covered. */
    bar: 320,
    /** The stamp comes down. */
    stamp: 180,
    /** A sheet slides in. */
    slip: 200,
    /** An email goes the whole way on the map of Dir3. */
    trip: 12_000,
    /** The lamp goes along the hidden line by itself. */
    lamp: 2600,
    /** As long as the lamp has to stay on the line before the visitor has seen it. */
    glance: 450,
  },
  stamp: {
    cleared: {
      box: [300, 190],
      path: "M14 10H286A4 4 0 0 1 290 14V176A4 4 0 0 1 286 180H14A4 4 0 0 1 10 176V14A4 4 0 0 1 14 10Z",
    },
    held: { box: [300, 190], path: "M6 95A144 89 0 0 1 294 95A144 89 0 0 1 6 95Z" },
    stopped: { box: [300, 190], path: "M44 6H256L294 44V146L256 184H44L6 146V44Z" },
  },
  mark: {
    cleared: { frame: "M1.5 3H18.5V17H1.5Z", sign: "M5.8 10.2L8.7 13L14.2 7.4", solid: false },
    held: { frame: "M1 10A9 7.5 0 0 1 19 10A9 7.5 0 0 1 1 10Z", sign: "M8 7V13M12 7V13", solid: false },
    stopped: { frame: "M6 1H14L19 6V14L14 19H6L1 14V6Z", sign: "M5.5 10H14.5", solid: true },
    unread: { frame: "M1.5 3H18.5V17H1.5Z", sign: "", solid: false },
    checking: { frame: "M1.5 3H18.5V17H1.5Z", sign: "M6.2 10H6.3M9.95 10H10.05M13.7 10H13.8", solid: false },
    declined: { frame: "M1.5 3H18.5V17H1.5Z", sign: "M7 7L13 13M13 7L7 13", solid: false },
  },
};

const dashed = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** `--desk`, `--stop-tint`, `--font-letter`, `--heading-gap`, `--radius-control`, `--motion-strip`, `--paper-lines` and so on. */
export function cssVariables(l: typeof look, locale: Locale): Record<`--${string}`, string> {
  const group = (prefix: string, values: Record<string, string>) =>
    Object.entries(values).map(([name, value]) => [`--${prefix}${dashed(name)}`, value]);
  const { font: heading, ...headings } = l.heading[locale];
  const stops = l.paperLines.map(({ colour, at }) => `${colour} ${at}`).join(", ");

  return Object.fromEntries([
    ...group("", l.colour),
    ...group("font-", { heading, ...l.font }),
    ...group("heading-", headings),
    ...group("radius-", l.radius),
    ...Object.entries(l.motion).map(([name, ms]) => [`--motion-${name}`, `${ms}ms`]),
    ["--paper-lines", `linear-gradient(90deg, ${stops})`],
  ]);
}
