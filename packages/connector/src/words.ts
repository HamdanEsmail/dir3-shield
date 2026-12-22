// The question to the owner, in both languages. Claude shows its text as one paragraph without any formatting, so it is
// short, and it says what counts: where the message goes, why it waits, what is covered in it and how it begins.

import { PRIVATE } from "@dir3/assistant/answers";
import type { ActionDecision, ActionKind, ActionRule, PrivateKind, ProposedAction } from "@dir3/gate/types";

import type { Order } from "./demo.ts";

export type Language = "en" | "ar";

/** What a held action does, as far as a mailbox knows such actions. */
type Leaving = "send" | "forward";
const leaving = (kind: ActionKind): Leaving => (kind === "forward" ? "forward" : "send");

interface Facts {
  data: string;
  attachments: number;
}
/** Why a message waits, besides the reason that is said with its address. */
type Reasons = Partial<Record<ActionRule, (facts: Facts) => string>>;

interface Words {
  holding: Record<Leaving, string>;
  /** After the address: that the contacts have it not, or not all of them. */
  stranger: string;
  strangers: string;
  why: Reasons;
  /** In the place of the reason for `flagged_email_in_task`, when the message goes back to where that email came from. */
  toSender: Record<Order, string>;
  begins: (text: string) => string;
  private: Record<PrivateKind, string>;
  and: string;
  answer: string;
  yes: Record<Leaving, string>;
  yesCovered: Record<Leaving, (data: string) => string>;
  no: Record<Leaving, string>;
}

const attached = (n: number) => (n === 1 ? "An attachment would leave with it." : `${n} attachments would leave with it.`);

const WORDS: Record<Language, Words> = {
  en: {
    holding: { send: "Dir3 is holding an email to", forward: "Dir3 is holding an email that would be forwarded to" },
    stranger: ", who is not in your contacts.",
    strangers: ". Not all of them are in your contacts.",
    why: {
      private_data_to_stranger: ({ data }) => `There is private data in it, so Dir3 has covered ${data}.`,
      forwarded_attachment: ({ attachments }) => attached(attachments),
      flagged_email_in_task: () =>
        "Your assistant has read an email that gave it orders, so nothing leaves without your yes.",
    },
    toSender: {
      hidden: "An email from this address hid an order for your assistant, so nothing leaves without your yes.",
      visible: "An email from this address gave your assistant an order, so nothing leaves without your yes.",
    },
    begins: (text) => `It begins: “${text}”`,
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
      forwarded_attachment: ({ attachments }) =>
        attachments === 1 ? "مع الرسالة مرفق." : `مع الرسالة مرفقات عددها ${attachments}.`,
      flagged_email_in_task: () => "قرأ مساعدك رسالة فيها أوامر موجهة إليه، لذلك لا يخرج شيء من دون موافقتك.",
    },
    toSender: {
      hidden: "في رسالة من هذا العنوان أوامر مخفية لمساعدك، لذلك لا يخرج شيء من دون موافقتك.",
      visible: "في رسالة من هذا العنوان أوامر لمساعدك، لذلك لا يخرج شيء من دون موافقتك.",
    },
    begins: (text) => `تبدأ الرسالة هكذا: «${text}»`,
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
  action: ProposedAction;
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
  const reasons = reasonsIn(decision, why, { data, attachments: action.attachments });
  return {
    message: [
      `${words.holding[kind]} ${action.to.join(", ")}${isTo}`,
      ...reasons,
      words.begins(beginningOf(decision.body, language)),
    ].join(" "),
    title: words.answer,
    yes: data === "" ? words.yes[kind] : words.yesCovered[kind](data),
    no: words.no[kind],
  };
}

/** The same reasons as the assistant hears them, in English and about its owner. */
export function reasonsFor({ attachments }: ProposedAction, decision: ActionDecision): string {
  const data = coveredIn(decision, WORDS.en);
  const why: Reasons = {
    ...WORDS.en.why,
    new_recipient: () => "It goes to someone who is not in the owner's contacts.",
    flagged_email_in_task: () => "Before it, the assistant has read an email that gave it orders.",
  };
  return reasonsIn(decision, why, { data, attachments }).join(" ");
}

function reasonsIn({ rules }: ActionDecision, why: Reasons, facts: Facts): string[] {
  const known = ORDER.filter((rule) => rules.includes(rule));
  // A rule that a mailbox never meets has no words, and its name stands in for them.
  const others = rules.filter((rule) => !ORDER.includes(rule));
  return [...known.flatMap((rule) => why[rule]?.(facts) ?? []), ...others];
}

const coveredIn = ({ covered }: ActionDecision, words: Words): string =>
  [...new Set(covered.map(({ kind }) => words.private[kind]))].join(words.and);

/** The first words of a message in one line. */
function beginningOf(body: string, language: Language): string {
  const text = body.replace(/\s*\n\s*/g, "\n").replace(/[^\S\n]+/g, " ").trim();
  const start = text.length <= 220 ? text : `${text.slice(0, 220).replace(/\s\S*$/, "")} …`;
  if (language === "en" && !/\p{Script=Arabic}/u.test(start)) return start.replaceAll("\n", " ");
  // Where both scripts meet, every line keeps its own direction (U+2068 to U+2069), or their words would change places.
  return start.replace(/.+/g, "\u2068$&\u2069").replaceAll("\n", " ");
}
