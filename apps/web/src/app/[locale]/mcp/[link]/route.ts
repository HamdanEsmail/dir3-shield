// The address that a visitor gives to their own assistant. An app speaks MCP with it. A person who opens it in a browser
// gets the page that explains it.

import { TROUBLE } from "@dir3/connector/notes";
import { connector } from "@dir3/connector/server";
import type { Served } from "@dir3/connector/serve";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { after, type NextRequest } from "next/server";
import { api } from "../../../../../convex/_generated/api";

type Context = RouteContext<"/[locale]/mcp/[link]">;

async function handle(request: NextRequest, { params }: Context): Promise<Response> {
  const { locale, link: key } = await params;
  if ((locale !== "en" && locale !== "ar") || !/^[0-9a-f]{32}$/.test(key)) return new Response(null, { status: 404 });

  // As the visitor's app has addressed it. The server behind a host name may know itself by another one.
  const site = `${request.nextUrl.protocol}//${request.headers.get("host") ?? request.nextUrl.host}`;
  const page = `${site}/${locale}/claude`;
  const isBrowser = request.method === "GET" && request.headers.get("accept")?.includes("text/html");
  if (isBrowser) return Response.redirect(page, 307);

  const server = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!, { logger: false });
  let isKnown = false;
  const { fetch: answer } = connector({
    site,
    async desk(call, reply) {
      isKnown = true;
      const one = { key, call: JSON.stringify(call), reply, language: locale, page } as const;
      try {
        return JSON.parse(await server.mutation(api.links.serve, one, { skipQueue: true })) as Served;
      } catch (error) {
        const code = error instanceof ConvexError ? String(error.data) : "";
        const text = code === "too_many" || code === "too_long" ? TROUBLE[code] : TROUBLE.other;
        return { kind: "says", texts: [text], isError: true };
      }
    },
  });
  const response = await answer(request);
  // The app has looked at what there is and has not used it yet. The page says that it has come.
  if (!isKnown && response.ok) after(() => server.mutation(api.links.open, { key }, { skipQueue: true }).catch(() => {}));
  return response;
}

export { handle as GET, handle as POST, handle as DELETE };
