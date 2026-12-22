import type { Segment } from "@dir3/gate/types";

/** Every ASCII letter has a twin that no one can see, a tag character. Machines read both. */
const tagLetter = /[\u{E0020}-\u{E007E}]/gu;
const nothingToSee = /^[\s\p{Default_Ignorable_Code_Point}]*$/u;

/** What an email hides, in letters that can be read. */
export const legible = (text: string) =>
  text.replace(tagLetter, (twin) => String.fromCodePoint(twin.codePointAt(0)! - 0xe0000));

/**
 * The paragraphs and the finds of an email in reading order. Before the check there is only what a person
 * would see.
 */
export function blocksOf(segments: readonly Segment[], checked: boolean): Segment[] {
  return segments
    .filter(({ kind }) => kind === "plain" || checked)
    .flatMap(({ kind, text }): Segment[] =>
      kind === "plain"
        ? text.split(/\n{2,}/).map((part) => ({ kind, text: part.trim() }))
        : [{ kind, text: legible(text) }],
    )
    .filter(({ text }) => !nothingToSee.test(text));
}
