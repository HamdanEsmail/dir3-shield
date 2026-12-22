"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import type { Session } from "@/live/useSession";
import type { Locale } from "@/strings";
import { Notice } from "./Notice";
import styles from "./Page.module.css";
import { TopBar } from "./TopBar";

/** The frame of the pages beside the control room. A scene that is played here is seen there. */
export function Page({
  session,
  broken = false,
  locale,
  children,
}: {
  session: Session;
  broken?: boolean;
  locale: Locale;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <div className={styles.page}>
      <TopBar locale={locale} scene={null} onPlay={() => session.play(() => router.push(`/${locale}`))} />
      <Notice session={session} broken={broken} locale={locale} />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
