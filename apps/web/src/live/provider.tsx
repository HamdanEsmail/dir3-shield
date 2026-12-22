"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";

// A run goes on by itself on the server, so a visitor who leaves in the middle of one gets no warning.
const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!, { unsavedChangesWarning: false });

/** The connection to the server. It opens when something on the page first asks for it. */
export function LiveProvider({ children }: { children: ReactNode }) {
  return <ConvexProvider client={convex}>{children}</ConvexProvider>;
}
