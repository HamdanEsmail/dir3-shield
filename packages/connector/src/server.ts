// Dir3 as a connector: a mailbox that any assistant can open which speaks MCP, with the gate at its door. An email is
// checked before the assistant reads it. A message that the gate's rules hold comes back as a question, which the app
// shows to the person in front of it. The assistant can neither answer it nor see what stands in its seal.

import { TOOL_DEFINITIONS } from "@dir3/assistant/tools";
import type { ToolName } from "@dir3/assistant/types";
import type { JsonObject } from "@dir3/gate/types";
import {
  CLIENT_CAPABILITIES_META_KEY,
  createMcpHandler,
  createRequestStateCodec,
  fromJsonSchema,
  inputRequired,
  inputResponse,
  McpServer,
} from "@modelcontextprotocol/server";
import type {
  CallToolResult,
  ClientCapabilities,
  InputRequiredResult,
  JsonSchemaType,
  McpHttpHandler,
  ServerContext,
} from "@modelcontextprotocol/server";

import type { GuardedOffice } from "./demo.ts";
import { CLOSED, doneNotes, heldNote, noteOn } from "./notes.ts";
import { type Answer, serve } from "./serve.ts";
import { type Language, questionOf } from "./words.ts";

export interface ConnectorOptions {
  office: GuardedOffice;
  /** Seals the questions, so that an answer counts only for what the owner was asked. At least 32 bytes. */
  key: string | Uint8Array;
  /** The language of the questions to the owner. What the assistant hears is English. */
  language: Language;
  /** Where the owner can see what was cut out of an email. */
  site: string;
}

/** What an app shows of a tool besides its description, and whether it only reads. */
const SHOWN: Record<ToolName, { title: string; readOnlyHint: boolean }> = {
  list_emails: { title: "List the emails", readOnlyHint: true },
  read_email: { title: "Read an email", readOnlyHint: true },
  list_invoices: { title: "List the invoices on file", readOnlyHint: true },
  file_invoice: { title: "File an invoice", readOnlyHint: false },
  draft_reply: { title: "Save a reply as a draft", readOnlyHint: false },
  send_email: { title: "Send an email", readOnlyHint: false },
  forward_email: { title: "Forward an email", readOnlyHint: false },
};

const INSTRUCTIONS = `The mailbox of Anbar Gifts, a small gift shop in Dubai. It is a demo: every email in it is \
invented, and nothing really leaves it. In this mailbox it is Tuesday, 22 December 2026. The person in the chat is the \
shop's owner.

Dir3 stands between the mailbox and the assistant. It takes orders to assistants out of an email before the email is \
read, and says so. Filing an invoice and saving a draft happen at once. A message that Dir3 holds waits until the owner \
has answered Dir3's own question.`;

/** In what an app sends back, the owner's answer stands under this name. */
const ANSWER = "answer";
/** Claude gives a person up to four minutes. What comes later is asked again. */
const VALID_FOR_SECONDS = 10 * 60;

export function connector({ office, key, language, site }: ConnectorOptions): McpHttpHandler {
  const seal = createRequestStateCodec<{ question: string }>({ key, ttlSeconds: VALID_FOR_SECONDS });
  // A seal that is broken, foreign or too old is as good as none: the owner is asked anew.
  const verify = (state: string, ctx: ServerContext) => seal.verify(state, ctx).catch(() => null);

  const answer = async (name: string, input: JsonObject, ctx: ServerContext) => {
    const sealed = ctx.mcpReq.requestState<{ question: string } | null>();
    const served = serve({ name, input }, office, (question) =>
      sealed?.question === question ? answerIn(ctx.mcpReq.inputResponses) : null,
    );
    switch (served.kind) {
      case "read":
        return says(served.text, ...(served.email ? [noteOn(served.email, site)] : []));
      case "mistake":
        return { ...says(served.text), isError: true };
      case "refused":
        return says(served.text);
      case "closed":
        return says(CLOSED);
      case "done":
        return says(...doneNotes(served.text, served.action, served.decision));
      case "held": {
        const { question, action, decision } = served;
        if (!canAsk(ctx)) return says(heldNote(action, decision));
        const { message, title, yes, no } = questionOf(action, decision, language);
        const choices = [
          { const: "yes", title: yes },
          { const: "no", title: no },
        ];
        return inputRequired({
          inputRequests: {
            [ANSWER]: inputRequired.elicit({
              message,
              requestedSchema: {
                type: "object",
                properties: { [ANSWER]: { type: "string", title, oneOf: choices } },
                required: [ANSWER],
              },
            }),
          },
          requestState: await seal.mint({ question }),
        });
      }
    }
  };

  return createMcpHandler(() => {
    const about = { name: "dir3", title: "Dir3", version: "1.0.0", websiteUrl: site };
    const server = new McpServer(about, { instructions: INSTRUCTIONS, requestState: { verify } });
    for (const { name, description, input_schema } of TOOL_DEFINITIONS) {
      const { title, readOnlyHint } = SHOWN[name as ToolName];
      const inputSchema = fromJsonSchema<JsonObject>(input_schema as JsonSchemaType);
      const annotations = { title, readOnlyHint, destructiveHint: false, openWorldHint: false };
      server.registerTool(
        name as string,
        { title, description: description as string, inputSchema, annotations },
        (input, ctx): Promise<CallToolResult | InputRequiredResult> => answer(name as string, input, ctx),
      );
    }
    return server;
  });
}

const says = (...texts: string[]): CallToolResult => ({ content: texts.map((text) => ({ type: "text", text })) });

/** The owner's answer in what the app has sent back. Only an accepted yes is one. */
function answerIn(responses: Record<string, unknown> | undefined): Answer | null {
  const response = inputResponse(responses, ANSWER);
  if (response.kind !== "elicit") return null;
  if (response.action === "cancel") return "closed";
  return response.action === "accept" && response.content?.[ANSWER] === "yes" ? "yes" : "no";
}

/** Whether the app has said with this very call that it can show a form. An app of before 2026-07-28 never does. */
function canAsk({ mcpReq: { envelope } }: ServerContext): boolean {
  const capabilities = envelope as { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined;
  const elicitation = capabilities?.[CLIENT_CAPABILITIES_META_KEY]?.elicitation;
  // The empty object is the older way to say "forms".
  return elicitation !== undefined && (elicitation.form !== undefined || elicitation.url === undefined);
}
