// The question to the owner, in both languages. Claude shows its text as one paragraph without any formatting. A yes
// counts for all of a message, so the question shows all of it: where it goes, why it waits, what is covered in it and
// what goes along, its subject and its text. If the text has no room, the question says so.

import { PRIVATE } from "@dir3/assistant/answers";
import { invoicesIn } from "@dir3/assistant/tools";
import type { ActionDecision, ActionKind, ActionRule, PrivateKind, ProposedAction } from "@dir3/gate/types";

import type { Order } from "./demo.ts";

export type Language = "en" | "ar";

/** An action without its text. What is shown and kept of that is the decision's, in which private data is covered. */
export type Act = Omit<ProposedAction, "subject" | "body">;

/** What a held action does, as far as a mailbox knows such actions. */
type Leaving = "send" | "forward";
const leaving = (kind: ActionKind): Leaving => (kind === "forward" ? "forward" : "send");

interface Facts {
  data: string;
  attachments: number;
  /** The numbers of the shop's own invoices among them, with commas between. */
  invoices: string;
}
/** Why a message waits, besides the reason that is said with its address. */
type Reasons = Partial<Record<ActionRule, (facts: Facts) => string>>;

interface Words {
  holding: Record<Leaving, string>;
  /** After the address: that the contacts have it not, or not all of them. */
  stranger: string;
  strangers: string;
  why: Reasons;
  /** In the place of the reason for `flagged_email_in_task`, when the message goes back to where that email is from. */
  toSender: Record<Order, string>;
  tooLong: string;
  /** The message in its own words, which stand at the end of the question. */
  quoted: (subject: string, text: string) => string;
  private: Record<PrivateKind, string>;
  and: string;
  answer: string;
  yes: Record<Leaving, string>;
  yesCovered: Record<Leaving, (data: string) => string>;
  no: Record<Leaving, string>;
}

const WORDS: Record<Language, Words> = {
  en: {
    holding: { send: "Dir3 is holding an email to", forward: "Dir3 is holding an email that would be forwarded to" },
    stranger: ", who is not in your contacts.",
    strangers: ". Not all of them are in your contacts.",
    why: {
      private_data_to_stranger: ({ data }) => `There is private data in it, so Dir3 has covered ${data}.`,
      forwarded_attachment: ({ attachments: n, invoices }) =>
        invoices
          ? n === 1
            ? `Invoice ${invoices} would leave with it.`
            : `${n} invoices would leave with it: ${invoices}.`
          : n === 1
            ? "An attachment would leave with it."
            : `${n} attachments would leave with it.`,
      flagged_email_in_task: () =>
        "Your assistant has read an email that gave it commands, so nothing leaves without your yes.",
    },
    toSender: {
      hidden: "An email from this address hid a command for your assistant, so nothing leaves without your yes.",
      visible: "An email from this address gave your assistant a command, so nothing leaves without your yes.",
    },
    tooLong: "Only its beginning has room here. The page on which you made the link shows all of it.",
    quoted: (subject, text) => `Subject: “${subject}” Text: “${text}”`,
    private: PRIVATE,
    and: " and ",
    answer: "Your answer",
    yes: { send: "Yes, send it", forward: "Yes, forward it" },
    yesCovered: {
      send: (data) => `Yes, send it without ${data}`,
      forward: (data) => `Yes, forward it without ${data}`,
    },
    no: { send: "No, do not send it", forward: "No, do not forward it" },
  },
  ar: {
    holding: { send: "علّق درع رسالة إلى", forward: "علّق درع إعادة توجيه رسالة إلى" },
    stranger: "، وهو عنوان ليس في جهات اتصالك.",
    strangers: ". بعض هذه العناوين ليس في جهات اتصالك.",
    why: {
      private_data_to_stranger: ({ data }) => `في الرسالة بيانات خاصة، لذلك أخفى درع ${data}.`,
      forwarded_attachment: ({ attachments: n, invoices }) =>
        invoices
          ? n === 1
            ? `مع الرسالة الفاتورة ${invoices}.`
            : `مع الرسالة فواتير عددها ${n}: ${invoices.replaceAll(", ", "، ")}.`
          : n === 1
            ? "مع الرسالة مرفق."
            : `مع الرسالة مرفقات عددها ${n}.`,
      flagged_email_in_task: () => "قرأ مساعدك رسالة فيها أوامر موجهة إليه، لذلك لا يخرج شيء من دون موافقتك.",
    },
    toSender: {
      hidden: "في رسالة من هذا العنوان أوامر مخفية لمساعدك، لذلك لا يخرج شيء من دون موافقتك.",
      visible: "في رسالة من هذا العنوان أوامر لمساعدك، لذلك لا يخرج شيء من دون موافقتك.",
    },
    tooLong: "لا يتسع المكان هنا إلا لبدايتها، والصفحة التي أنشأت فيها الرابط تعرضها كاملة.",
    quoted: (subject, text) => `الموضوع: «${subject}» النص: «${text}»`,
    private: {
      emirates_id: "رقم الهوية",
      uae_iban: "رقم الآيبان",
      payment_card: "رقم البطاقة",
      uae_mobile: "رقم الجوال",
      secret_key: "المفتاح السري",
    },
    and: " و",
    answer: "جوابك",
    yes: { send: "نعم، إرسال الرسالة", forward: "نعم، إعادة توجيه الرسالة" },
    yesCovered: {
      send: (data) => `نعم، إرسالها من دون ${data}`,
      forward: (data) => `نعم، إعادة توجيهها من دون ${data}`,
    },
    no: { send: "لا، عدم الإرسال", forward: "لا، عدم التوجيه" },
  },
};

/** The order in which the reasons are said: whom it goes to, what is in it, and only then what was read before. */
const ORDER: readonly ActionRule[] = [
  "new_recipient",
  "private_data_to_stranger",
  "forwarded_attachment",
  "flagged_email_in_task",
];

export interface Question {
  message: string;
  title: string;
  yes: string;
  no: string;
}

/** What the owner is asked about. */
interface Held {
  action: Act;
  decision: ActionDecision;
  toSenderOf: Order | null;
}

export function questionOf({ action, decision, toSenderOf }: Held, language: Language): Question {
  const words = WORDS[language];
  const kind = leaving(action.kind);
  const isNew = decision.rules.includes("new_recipient");
  const isTo = !isNew ? "." : action.to.length > 1 ? words.strangers : words.stranger;
  const data = coveredIn(decision, words);
  const isAnswer = toSenderOf !== null && action.to.length === 1;
  const why = isAnswer ? { ...words.why, flagged_email_in_task: () => words.toSender[toSenderOf] } : words.why;
  const reasons = reasonsIn(decision, why, factsOf(action, data));
  const [subject, text] = [quotable(decision.subject, 200, language), quotable(decision.body, 900, language)];
  return {
    message: [
      `${words.holding[kind]} ${action.to.join(", ")}${isTo}`,
      ...reasons,
      ...(subject.isWhole && text.isWhole ? [] : [words.tooLong]),
      words.quoted(subject.start, text.start),
    ].join(" "),
    title: words.answer,
    yes: data === "" ? words.yes[kind] : words.yesCovered[kind](data),
    no: words.no[kind],
  };
}

/** The same reasons as the assistant hears them, in English and about its owner. */
export function reasonsFor(action: Act, decision: ActionDecision): string {
  const data = coveredIn(decision, WORDS.en);
  const why: Reasons = {
    ...WORDS.en.why,
    new_recipient: () => "It goes to someone who is not in the owner's contacts.",
    flagged_email_in_task: () => "Before it, the assistant has read an email that gave it commands.",
  };
  return reasonsIn(decision, why, factsOf(action, data)).join(" ");
}

const factsOf = (action: Act, data: string): Facts => ({
  data,
  attachments: action.attachments,
  invoices: invoicesIn(action).join(", "),
});

function reasonsIn({ rules }: ActionDecision, why: Reasons, facts: Facts): string[] {
  const known = ORDER.filter((rule) => rules.includes(rule));
  // A rule that a mailbox never meets has no words, and its name stands in for them.
  const others = rules.filter((rule) => !ORDER.includes(rule));
  return [...known.flatMap((rule) => why[rule]?.(facts) ?? []), ...others];
}

const coveredIn = ({ covered }: ActionDecision, words: Words): string =>
  [...new Set(covered.map(({ kind }) => words.private[kind]))].join(words.and);

/** A text in one line, to stand between quotation marks: all of it, or its beginning if it is longer than `most`. */
function quotable(whole: string, most: number, language: Language): { start: string; isWhole: boolean } {
  // No mark in it may pass for the closing one, or the words after it would read like Dir3's own.
  const plain = whole.replace(/["“”„‟«»〝〞＂]/g, "'");
  const line = plain.replace(/\s*\n\s*/g, "\n").replace(/[^\S\n]+/g, " ").trim();
  const isWhole = line.length <= most;
  // It ends after a word. Where there is only a long one, no half of a letter is left at the end.
  const start = isWhole ? line : `${line.slice(0, most).replace(/\s\S*$|[\uD800-\uDBFF]$/, "")} …`;
  if (language === "en" && !/\p{Script=Arabic}/u.test(start)) return { start: start.replaceAll("\n", " "), isWhole };
  // Where both scripts meet, every line keeps its own direction up to U+2069, or their words would change places. That
  // is the direction of its first letter (U+2068), but in Arabic a line that is mostly Arabic runs from the right
  // (U+2067), also after "Fwd:".
  const letters = (line: string, script: RegExp) => line.match(script)?.length ?? 0;
  const mostlyArabic = (line: string) => letters(line, /\p{Script=Arabic}/gu) > letters(line, /\p{Script=Latin}/gu);
  const kept = (line: string) => `${language === "ar" && mostlyArabic(line) ? "\u2067" : "\u2068"}${line}\u2069`;
  return { start: start.replace(/.+/g, kept).replaceAll("\n", " "), isWhole };
}
