import type { Metadata } from "next";
import { type Locale, stringsFor } from "@/strings";
import { icons } from "./icons";

/** Where the site is. Vercel sets it when it builds; anywhere else nobody but the visitor's own browser reads it. */
const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;

/**
 * What a page says of itself outside of it: its name in the browser's tab, what a shared link to it shows, and where it
 * is in the other language. `path` comes after the language.
 */
export function headOf(locale: Locale, path: "" | `/${string}` = "", title?: string): Metadata {
  const { page } = stringsFor(locale);
  // The picture is made by tools/share-picture.mjs.
  const images = [{ url: "/share.jpg", width: 2400, height: 1260, alt: page.picture }];
  const shown = { title: title ?? page.title, description: page.description };
  return {
    ...shown,
    metadataBase: site ? new URL(`https://${site}`) : undefined,
    icons,
    openGraph: { type: "website", siteName: "Dir3", ...shown, images },
    twitter: { card: "summary_large_image" },
    alternates: { languages: { en: `/en${path}`, ar: `/ar${path}` } },
  };
}
