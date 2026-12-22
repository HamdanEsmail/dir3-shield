// The question to the owner, in both languages. Claude shows its text as one paragraph without any formatting, so it is
// short, and it says what counts: where the message goes, why it waits and what is covered in it.

import { PRIVATE } from "@dir3/assistant/answers";
import type { ActionDecision, ActionKind, ActionRule, PrivateKind, ProposedAction } from "@dir3/gate/types";

export type Language = "en" | "ar";

/** What a held action does, as far as a mailbox knows such actions. */
type Leaving = "send" | "forward";
const leaving = (kind: ActionKind): Leaving => (kind === "forward" ? "forward" : "send");

interface Words {
  holding: Record<Leaving, (to: string) => string>;
  /** Why it waits. A rule that a mailbox never meets has no words here, and its name stands in for them. */
  why: Partial<Record<ActionRule, (facts: { to: string; several: boolean; data: string; attachments: number }) => string>>;
  private: Record<PrivateKind, string>;
  and: string;
  answer: string;
  yes: Record<Leaving, string>;
  yesCovered: Record<Leaving, (data: string) => string>;
  no: Record<Leaving, string>;
}

const WORDS: Record<Language, Words> = {
  en: {
    holding: {
      send: (to) => `Dir3 is holding an email to ${to}.`,
      forward: (to) => `Dir3 is holding an email that would go on to ${to}.`,
    },
    why: {
      private_data_to_stranger: ({ data }) => `There is private data in it, so Dir3 has covered ${data}.`,
      new_recipient: ({ to, several }) =>
        several ? "Someone that it goes to is not in your contacts." : `${to} is not in your contacts.`,
      flagged_email_in_task: () =>
        "An email in this mailbox did not pass the check, so nothing leaves without your yes.",
      forwarded_attachment: ({ attachments }) =>
        attachments === 1 ? "An attachment would leave with it." : `${attachments} attachments would leave with it.`,
    },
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
    holding: {
      send: (to) => `علّق درع رسالة إلى ${to} بانتظار جوابك.`,
      forward: (to) => `علّق درع إعادة توجيه رسالة إلى ${to} بانتظار جوابك.`,
    },
    why: {
      private_data_to_stranger: ({ data }) => `في الرسالة بيانات خاصة، لذلك أخفى درع ${data}.`,
      new_recipient: ({ several }) =>
        several ? "أحد المستلمين ليس من جهات اتصالك." : "المستلم ليس من جهات اتصالك.",
      flagged_email_in_task: () => "في هذا البريد رسالة لم تجتز الفحص، لذلك لا يخرج شيء من دون موافقتك.",
      forwarded_attachment: () => "مع الرسالة مرفق سيُرسل أيضاً.",
    },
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

/** The order in which the reasons are said: whom it goes to, what is in it, and only then the state of the mailbox. */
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

export function questionOf(action: ProposedAction, decision: ActionDecision, language: Language): Question {
  const words = WORDS[language];
  const kind = leaving(action.kind);
  const to = action.to.join(", ");
  const data = [...new Set(decision.covered.map(({ kind }) => words.private[kind]))].join(words.and);
  const facts = { to, several: action.to.length > 1, data, attachments: action.attachments };
  const rules = [...ORDER.filter((rule) => decision.rules.includes(rule)), ...others(decision)];
  const reasons = rules.map((rule) => words.why[rule]?.(facts) ?? rule);
  return {
    message: [words.holding[kind](to), ...reasons].join(" "),
    title: words.answer,
    yes: data === "" ? words.yes[kind] : words.yesCovered[kind](data),
    no: words.no[kind],
  };
}

const others = ({ rules }: ActionDecision) => rules.filter((rule) => !ORDER.includes(rule));
