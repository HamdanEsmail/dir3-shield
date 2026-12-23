// Dir3 as a connector: a mailbox that any assistant can open which speaks MCP, with the gate at its door. An email is
// checked before the assistant reads it. A message that the gate's rules hold comes back as a question, which the app
// shows to the person in front of it. No tool answers it.

import { TOOL_DEFINITIONS } from "@dir3/assistant/tools";
import type { ToolName } from "@dir3/assistant/types";
import type { JsonObject } from "@dir3/gate/types";
import {
  CLIENT_CAPABILITIES_META_KEY,
  createMcpHandler,
  fromJsonSchema,
  inputRequired,
  inputResponse,
  INVALID_REQUEST,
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

import type { Call, Reply, Served } from "./serve.ts";

export interface ConnectorOptions {
  /** Serves a call. What has to be remembered between two calls is remembered there, and nothing of it here. */
  desk(call: Call, reply: Reply | null): Promise<Served>;
  /** The site that an app names as the connector's own. */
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

Dir3 stands between the mailbox and the assistant. It takes commands to assistants out of an email before the email \
is read, and says so. Filing an invoice and saving a draft happen at once. A message that Dir3 holds waits until the owner \
has answered Dir3's own question.`;

/** In what an app sends back, the owner's answer stands under this name. */
const ANSWER = "answer";

/** The longest request that is read, in bytes. Whoever serves a call may take less. */
const LONGEST = 64 * 1024;

/** The tools never change. Said so, no app keeps a connection open to hear about it. */
const CAPABILITIES = { tools: { listChanged: false } };

export function connector({ desk, site }: ConnectorOptions): Pick<McpHttpHandler, "fetch"> {
  const answer = async (name: string, input: JsonObject, ctx: ServerContext) => {
    // The id of the question comes back through the app. It opens nothing by itself: the desk knows what it has asked.
    const question = ctx.mcpReq.requestState<unknown>();
    const said = answerIn(ctx.mcpReq.inputResponses);
    const served = await desk({ name, input }, typeof question === "string" && said ? { question, answer: said } : null);
    if (served.kind === "says") return says(served.texts, served.isError);
    if (!canAsk(ctx)) return says([served.held], false);
    const { message, title, yes, no } = served.question;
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
      requestState: served.id,
    });
  };

  const open = () => {
    const about = { name: "dir3", title: "Dir3", version: "1.0.0", websiteUrl: site };
    const server = new McpServer(about, { instructions: INSTRUCTIONS, capabilities: CAPABILITIES });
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
  };
  const { fetch } = createMcpHandler(open, { maxRequestBodySize: LONGEST });
  return {
    async fetch(request) {
      // The protocol once took a list of messages, too. Then one request could make a hundred calls.
      const isList = request.method === "POST" && /^\s*\[/.test(await request.clone().text());
      return isList ? Response.json(ONE_BY_ONE, { status: 400 }) : fetch(request);
    },
  };
}

const ONE_BY_ONE = {
  jsonrpc: "2.0",
  id: null,
  error: { code: INVALID_REQUEST, message: "Invalid request: one message at a time, not a list of them." },
};

const says = (texts: string[], isError: boolean): CallToolResult => ({
  content: texts.map((text) => ({ type: "text", text })),
  ...(isError && { isError }),
});

/** The owner's answer in what the app has sent back. Only an accepted yes is one. */
function answerIn(responses: Record<string, unknown> | undefined): Reply["answer"] | null {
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
