"use client";

import { useConvexConnectionState, useMutation, useQuery_experimental } from "convex/react";
import type { FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RecordEntry } from "@dir3/gate/types";
import type { ControlRoomView, SceneNumber } from "@/view/types";
import { api } from "../../convex/_generated/api";
import { storeOf, useStore } from "./store";

/** Why something did not happen. The notice under the top bar says it. */
export type Trouble =
  | { kind: "silent" }
  | { kind: "failed"; again(): void }
  | { kind: "crowded"; ms: number; again(): void }
  | { kind: "wait"; limit: "plays" | "checks" | "checksHour" | "checksToday"; ms: number }
  | { kind: "broken" };

/** One thing that a visitor asked for, from the call to what follows from it. It throws when the call is rejected. */
type Flow = () => Promise<Trouble | void>;

/** So long a press may wait for the server without a word about it. */
const SILENCE_MS = 5000;

export interface Session {
  /** Null until the page runs in a browser. */
  key: string | null;
  trouble: Trouble | null;
  /** Whether a flow of this name is under way. A second one of the same name is not begun. */
  isBusy(name: string): boolean;
  attempt(flow: Flow, name?: string): void;
  /** Plays a scene from its start. */
  play(scene: SceneNumber): void;
}

// What is under way, and what did not go through on which page. A check that runs while the visitor changes the language
// goes on, and the other page says so.
const underWay = storeOf<readonly string[]>([]);
const troubles = storeOf<{ on: string; what: Trouble | null }>({ on: "", what: null });

/** The page behind an address, the same one in both languages. */
const pageAt = (pathname: string) => pathname.replace(/^\/[^/]*/, "");

let waiting: ReturnType<typeof setTimeout> | undefined;

function setTrouble(on: string, what: Trouble | null) {
  troubles.set({ on, what });
  // "In 20 seconds" is true for 20 seconds. Then a visitor for whom there was no room is let in without a press.
  clearTimeout(waiting);
  if (what?.kind !== "wait" && what?.kind !== "crowded") return;
  const next = what.kind === "crowded" ? what.again : () => setTrouble(on, null);
  waiting = setTimeout(next, Math.min(what.ms, 2 ** 31 - 1));
}

async function attempt(flow: Flow, name?: string): Promise<void> {
  if (name && underWay.now().includes(name)) return;
  if (name) underWay.set([...underWay.now(), name]);
  const page = pageAt(location.pathname);
  setTrouble(page, null);
  // Two flows can be under way at once. One that goes through takes back its own words, not those of the other.
  let said: Trouble | null = null;
  const say = (next: Trouble | null) => {
    if (next || troubles.now().what === said) setTrouble(page, next);
    said = next;
  };
  // A check of the visitor's own text may take its time, and its page says so.
  const timer = name === "check" ? undefined : setTimeout(() => say({ kind: "silent" }), SILENCE_MS);
  try {
    say((await flow()) ?? null);
  } catch (error) {
    const again = () => void attempt(flow, name);
    const ms = error instanceof ConvexError && error.data.code === "too_many" ? error.data.retryAfterMs : null;
    say(ms === null ? { kind: "failed", again } : { kind: "crowded", ms, again });
  }
  clearTimeout(timer);
  if (name) underWay.set(underWay.now().filter((one) => one !== name));
}

export function useSession(): Session {
  const key = useKey("dir3.key");
  const busy = useStore(underWay);
  const { on, what } = useStore(troubles);
  const page = pageAt(usePathname());
  const begin = useMutation(api.scenes.play);

  return {
    key,
    trouble: on === page ? what : null,
    isBusy: (name) => busy.includes(name),
    attempt,
    play(scene) {
      if (!key) return;
      void attempt(async () => {
        const answer = await begin({ key, scene });
        if (!answer.ok) return { kind: "wait", limit: "plays", ms: answer.retryAfterMs };
      }, "play");
    },
  };
}

/** Turns the switch "Check without Claude". It moves under the finger, not when the server has heard of it. */
export function useDeviceOnly({ key, attempt }: Session): (on: boolean) => void {
  const turn = useMutation(api.sessions.deviceOnly).withOptimisticUpdate((store, { key, on }) => {
    const view = store.getQuery(api.sessions.view, { key });
    if (view) store.setQuery(api.sessions.view, { key }, { ...view, onDeviceOnly: on });
  });
  return (on) => {
    if (key) attempt(() => turn({ key, on }).then(() => {}));
  };
}

/** The visitor's control room, and anew whenever it changes. */
export const useView = (session: Session) =>
  useKept<ControlRoomView | null>(session, api.sessions.view, (view) => view === null);

/** The visitor's whole record. */
export const useRecord = (session: Session) =>
  useKept<RecordEntry[]>(session, api.record.list, (entries) => entries.length === 0);

/** What the server keeps under the key. When it has no session for it, or none any more, it is asked to open one. */
function useKept<Kept>(
  { key, attempt }: Session,
  query: FunctionReference<"query", "public", { key: string }, Kept>,
  isMissing: (kept: Kept) => boolean,
): { kept: Kept | undefined; broken: boolean } {
  const open = useMutation(api.sessions.open);
  const answer = useQuery_experimental({ query, args: key ? { key } : "skip" });
  const kept = answer.status === "success" && !isMissing(answer.data) ? answer.data : undefined;
  const missing = answer.status === "success" && kept === undefined;
  useEffect(() => {
    if (key && missing) attempt(() => open({ key }).then(() => {}), "open");
  }, [key, missing, attempt, open]);
  return { kept, broken: answer.status === "error" };
}

/** Whether the connection has been away for a while. Only for a component that does not run on the server. */
export function useCutOff(): boolean {
  const { isWebSocketConnected: isOpen } = useConvexConnectionState();
  const [isCutOff, setIsCutOff] = useState(false);
  const lostAt = useRef<number>(undefined);
  useEffect(() => {
    if (!isOpen) {
      lostAt.current ??= performance.now();
      const timer = setTimeout(() => setIsCutOff(true), lostAt.current + 4000 - performance.now());
      return () => clearTimeout(timer);
    }
    // It counts only once it has lasted: a connection that closes again at once was another try that failed.
    const timer = setTimeout(() => {
      lostAt.current = undefined;
      setIsCutOff(false);
    }, 1500);
    return () => clearTimeout(timer);
  }, [isOpen]);
  return isCutOff;
}

// A key: made once and kept in the browser under a name, so that every tab and both languages show the same run.

const own = new Map<string, string>();

/** Null until the page runs in a browser. */
export const useKey = (name: "dir3.key" | "dir3.link"): string | null =>
  useSyncExternalStore(onOtherTab, () => keptKey(name), () => null);

function keptKey(name: string): string {
  try {
    const kept = localStorage.getItem(name);
    if (kept && /^[0-9a-f]{32}$/.test(kept)) return kept;
    localStorage.setItem(name, ownKey(name));
  } catch {
    // The browser keeps nothing for this page. The key then lasts as long as the page is open.
  }
  return ownKey(name);
}

function ownKey(name: string): string {
  const key = own.get(name) ?? newKey();
  own.set(name, key);
  return key;
}

const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

function onOtherTab(tell: () => void) {
  addEventListener("storage", tell);
  return () => removeEventListener("storage", tell);
}
