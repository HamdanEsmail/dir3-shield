import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { cssVariables, look } from "@/design/look";
import { LiveProvider } from "@/live/provider";
import { stringsFor } from "@/strings";
import { fonts } from "../fonts";
import { icons } from "../icons";
import "./base.css";
// What error.tsx looks like. If it alone asked for this, every page would have the browser load it in vain.
import "@/components/Lost.module.css";

export const viewport: Viewport = { themeColor: look.colour.paper };

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const { title, description, picture } = stringsFor(locale === "ar" ? "ar" : "en").page;
  // The picture is made by tools/share-picture.mjs.
  const images = [{ url: "/share.jpg", width: 2400, height: 1260, alt: picture }];
  return {
    title,
    description,
    icons,
    openGraph: { type: "website", siteName: "Dir3", title, description, images },
    twitter: { card: "summary_large_image" },
  };
}

/** Every other word in the place of a language is an address that leads nowhere. */
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ locale: "en" }, { locale: "ar" }];
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (locale !== "en" && locale !== "ar") notFound();

  return (
    <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} className={fonts} style={cssVariables(look, locale)}>
      <body>
        <noscript>{stringsFor(locale).page.noScript}</noscript>
        <LiveProvider>{children}</LiveProvider>
      </body>
    </html>
  );
}
