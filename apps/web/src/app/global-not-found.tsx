import type { Metadata } from "next";
import { Lost } from "@/components/Lost";
import { cssVariables, look } from "@/design/look";
import { stringsFor } from "@/strings";
import "./[locale]/base.css";
import { fonts } from "./fonts";
import { icons } from "./icons";

export const metadata: Metadata = { title: `Dir3: ${stringsFor("en").page.lost}`, icons };

/** For every address that leads nowhere. No layout stands around it, so it brings the whole page. */
export default function NotFound() {
  return (
    <html lang="en" className={fonts} style={cssVariables(look, "en")}>
      <body>
        <Lost says="lost" locales={["en", "ar"]} />
      </body>
    </html>
  );
}
