"use client";

import { ConvexProvider, ConvexReactClient, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

function Answer() {
  const answer = useQuery(api.health.ping);
  return (
    <p>
      Server: <span data-testid="server">{answer ?? "no answer yet"}</span>
    </p>
  );
}

/** Asks the Convex server from the browser and shows what it says. */
export function ServerAnswer() {
  return (
    <ConvexProvider client={convex}>
      <Answer />
    </ConvexProvider>
  );
}
