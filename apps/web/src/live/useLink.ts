"use client";

import { useMutation, useQuery_experimental } from "convex/react";
import type { LinkView } from "@/view/types";
import { api } from "../../convex/_generated/api";
import { type Session, useKey } from "./useSession";

export interface Link {
  /** Null until the page runs in a browser. */
  key: string | null;
  /** What was done behind the link, and anew whenever it changes. Null until an app has opened it. */
  view: LinkView | null | undefined;
  broken: boolean;
  /** What became of the last answer on this page; "late" when the question had been closed before. */
  answer(questionId: string, said: "yes" | "no", then: (came: "taken" | "late") => void): void;
  startOver(): void;
}

/** The mailbox of the visitor's own assistant, which its app opens with a link. The link has a key of its own. */
export function useLink({ attempt }: Session): Link {
  const key = useKey("dir3.link");
  const result = useQuery_experimental({ query: api.links.view, args: key ? { key } : "skip" });
  const say = useMutation(api.links.answer);
  const begin = useMutation(api.links.startOver);
  return {
    key,
    view: result.status === "success" ? result.data : undefined,
    broken: result.status === "error",
    answer(id, said, then) {
      if (key) attempt(async () => then(await say({ key, id, said })), "answer");
    },
    startOver() {
      if (key) attempt(() => begin({ key }).then(() => {}), "startOver");
    },
  };
}
