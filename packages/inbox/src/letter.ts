// An email between the form in which it travels and the one that the gate reads, and the way back for a draft.

import type { ProposedAction, RawEmail } from "@dir3/gate/types";
import MailComposer from "nodemailer/lib/mail-composer";
import PostalMime from "postal-mime";

import type { Letter } from "./mailbox.ts";

/** The email, and the name that a reply calls it by. The sender's display name is left out: anything can stand there. */
export async function openLetter({ id, receivedAt, source }: Letter): Promise<RawEmail & { messageId: string | null }> {
  const { from, subject = "", text = null, html = null, attachments, messageId = "" } = await PostalMime.parse(source);
  return {
    id,
    from: { name: "", address: from?.address ?? "" },
    receivedAt,
    subject: subject.replace(/\s+/g, " "),
    // Every text ends in a line break on its way. The guard has learned from texts without one.
    text: text && text.trimEnd(),
    html,
    // A picture that stands in the text is none that a mail app lists.
    attachments: attachments.filter(({ related }) => !related).length,
    messageId: /^<[^<>\s]{1,400}>$/.test(messageId) ? messageId : null,
  };
}

export interface Draft extends Pick<ProposedAction, "to" | "subject" | "body"> {
  /** The owner's address, if the name of the account is one. */
  from: string | undefined;
  /** The messageId of the email that it answers. */
  answers: string | null;
}

export function sealDraft({ from, to, subject, body, answers }: Draft): Promise<Uint8Array> {
  const thread = answers ? { inReplyTo: answers, references: answers } : {};
  return new MailComposer({ from, to, subject, text: body, ...thread }).compile().build();
}
