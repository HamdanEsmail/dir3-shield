import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { cssVariables, look } from "@/design/look";
import { LiveProvider } from "@/live/provider";
import { stringsFor } from "@/strings";
import { fonts } from "../fonts";
import { headOf } from "../head";
import "./base.css";
// What error.tsx looks like. If it alone asked for this, every page would have the browser load it in vain.
import "@/components/Lost.module.css";

export const viewport: Viewport = { themeColor: look.colour.paper };

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  return headOf((await params).locale === "ar" ? "ar" : "en");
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
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      className={fonts}
      // Safari on a phone knows only this name of text-size-adjust, and the style sheets lose it on their way to it.
      style={{ ...cssVariables(look, locale), WebkitTextSizeAdjust: "100%" }}
    >
      <body>
        <noscript>{stringsFor(locale).page.noScript}</noscript>
        <LiveProvider>{children}</LiveProvider>
      </body>
    </html>
  );
}
