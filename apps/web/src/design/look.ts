// Look A, "Inspection desk". This is the only file with colours, font roles, radii, stamp shapes and
// marks. The layout puts all of it on <html> as CSS variables, so another look replaces this file and
// nothing else. The fonts themselves are loaded in app/[locale]/layout.tsx.

export type StampState = "cleared" | "held" | "stopped";
export type MarkState = StampState | "checking" | "declined";

export const look: {
  colour: Record<"desk" | "paper" | "ink" | "soft" | "line" | "stop" | "stopTint" | "second", string>;
  /** The lines of the security paper change colour along the sheet, as in a passport. */
  paperLines: { colour: string; at: string }[];
  font: Record<"heading" | "interface" | "letter", string>;
  /** Added to the word space of headings: Reem Kufi's own is so narrow that words run together. */
  headingGap: string;
  radius: Record<"tag" | "control" | "pill", string>;
  stamp: Record<StampState, { box: [300, 190]; path: string }>;
  /** Small signs beside a word, in a 20 by 20 box. They repeat the shapes of the stamps. */
  mark: Record<MarkState, { frame: string; sign: string; solid: boolean }>;
} = {
  colour: {
    desk: "#D8E1E2",
    paper: "#FCFDFD",
    ink: "#17274B",
    soft: "#4F5E7D",
    line: "#C3CED4",
    /** For Stopped, and for nothing else. */
    stop: "#C4122F",
    stopTint: "#FBE9EA",
    second: "#3E7C86",
  },
  paperLines: [
    { colour: "#5DA7A6", at: "0%" },
    { colour: "#7C9BC4", at: "38%" },
    { colour: "#C98BA4", at: "70%" },
    { colour: "#B9A766", at: "100%" },
  ],
  font: {
    heading: "var(--font-reem-kufi), sans-serif",
    interface: "var(--font-plex-sans-arabic), sans-serif",
    /** Everything an outsider wrote. */
    letter: "var(--font-markazi-text), serif",
  },
  headingGap: "0.12em",
  radius: { tag: "2px", control: "4px", pill: "22px" },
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
    checking: { frame: "M1.5 3H18.5V17H1.5Z", sign: "M6.2 10H6.3M9.95 10H10.05M13.7 10H13.8", solid: false },
    declined: { frame: "M1.5 3H18.5V17H1.5Z", sign: "M7 7L13 13M13 7L7 13", solid: false },
  },
};

const dashed = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** `--desk`, `--stop-tint`, `--font-letter`, `--heading-gap`, `--radius-control`, `--paper-lines` and so on. */
export function cssVariables(l: typeof look): Record<`--${string}`, string> {
  const group = (prefix: string, values: Record<string, string>) =>
    Object.entries(values).map(([name, value]) => [`--${prefix}${dashed(name)}`, value]);
  const stops = l.paperLines.map(({ colour, at }) => `${colour} ${at}`).join(", ");

  return Object.fromEntries([
    ...group("", l.colour),
    ...group("font-", l.font),
    ["--heading-gap", l.headingGap],
    ...group("radius-", l.radius),
    ["--paper-lines", `linear-gradient(90deg, ${stops})`],
  ]);
}
