"use client";

import type { ReactNode } from "react";
import type { Session } from "@/live/useSession";
import type { Locale } from "@/strings";
import { Foot } from "./Foot";
import { Notice } from "./Notice";
import styles from "./Page.module.css";
import { TopBar } from "./TopBar";

/** The frame of the pages beside the control room. A page without a session asks the server for nothing. */
export function Page({
  session,
  broken = false,
  locale,
  children,
}: {
  session?: Session;
  broken?: boolean;
  locale: Locale;
  children: ReactNode;
}) {
  return (
    <div className={styles.page}>
      <TopBar locale={locale} />
      {session && <Notice session={session} broken={broken} locale={locale} />}
      <main className={styles.main}>{children}</main>
      <Foot locale={locale} />
    </div>
  );
}
