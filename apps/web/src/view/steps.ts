import type { ActionKind, RecordEntry } from "@dir3/gate/types";
import type { MarkState } from "@/design/look";
import { type EntryWords, type Locale, fill, stringsFor } from "@/strings";
import { date } from "./time";

/** What the page says about one record entry. */
export interface Step extends EntryWords {
  mark: MarkState;
}

export const isAnswer = ({ kind }: RecordEntry) => kind === "owner_yes" || kind === "owner_no";

/** The owner's answer, when this run has one. */
export const answerOf = (steps: readonly RecordEntry[]) => steps.findLast(isAnswer) ?? null;

/** Whether a message has left in this run. */
export const hasSent = (steps: readonly RecordEntry[]) =>
  steps.some(
    ({ kind, data }) =>
      (kind === "owner_yes" || kind === "action_allowed") && (data.action === "send" || data.action === "forward"),
  );

const marks: Record<RecordEntry["kind"], MarkState> = {
  email_cleared: "cleared",
  email_stopped: "stopped",
  text_checked: "cleared",
  action_allowed: "cleared",
  action_held: "held",
  action_blocked: "stopped",
  owner_yes: "cleared",
  owner_no: "declined",
};

/** `steps` are the entries of the same run: they tell whether a held step has been answered. */
export function stepOf(entry: RecordEntry, steps: readonly RecordEntry[], locale: Locale): Step {
  const s = stringsFor(locale);
  const { kind, data } = entry;
  const mark = marks[kind];

  if (kind === "email_stopped") {
    if (data.placed === false) return { mark, ...s.entry.email_stopped_whole };
    const hidden = Array.isArray(data.hidden) ? data.hidden.length > 0 : Boolean(data.hidden);
    return { mark, ...(hidden ? s.entry.email_stopped : s.entry.email_stopped_visible) };
  }
  if (kind === "email_cleared" || kind === "text_checked") return { mark, ...s.entry[kind] };

  const words = s.entry[kind][String(data.action) as ActionKind] ?? s.entry[kind].send;
  if (kind === "action_held" && answerOf(steps.slice(steps.indexOf(entry) + 1))) {
    return { mark, ...words, note: s.activity.answered };
  }
  const hadPrivateData = Array.isArray(data.rules) && data.rules.includes("private_data_to_stranger");
  if (kind === "owner_yes" && hadPrivateData) return { mark, ...words, note: s.activity.covered };
  if (kind === "action_allowed") return { mark, ...words, note: detailsOf(entry, locale) || words.note };
  return { mark, ...words };
}

/**
 * "AED 4,380, due 21 January 2027" from { total: "AED 4,380", due: "2027-01-21" }. Without these two
 * the values are listed as they are: the assistant writes them, so any other form can come.
 */
export function detailsOf({ data }: Pick<RecordEntry, "data">, locale: Locale): string {
  if (typeof data.details !== "object" || data.details === null || Array.isArray(data.details)) return "";
  const { total, due, ...rest } = data.details;
  const { details } = stringsFor(locale).activity;

  const dueDate = typeof due === "string" && date(due, locale);
  const known = [
    typeof total === "string" && fill(details.amount, { amount: money(total, locale) }),
    dueDate && fill(details.due, { date: dueDate }),
  ].filter((text) => text);
  const texts = known.length > 0 ? known : Object.values(rest).filter((value) => typeof value === "string");
  return texts.join(locale === "ar" ? "، " : ", ");
}

/** "AED 4,380" in Arabic is "4,380 درهماً"; the word follows the number, as Arabic asks. */
function money(text: string, locale: Locale): string {
  const amount = /^AED\s*([\d,.]+)$/.exec(text.trim())?.[1];
  if (locale === "en" || !amount) return text;
  const form = new Intl.PluralRules("ar").select(Number(amount.replaceAll(",", "")));
  return `${amount} ${form === "few" ? "دراهم" : form === "many" ? "درهماً" : "درهم"}`;
}
