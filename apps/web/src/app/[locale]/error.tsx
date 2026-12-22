"use client";

import { useParams } from "next/navigation";
import { Lost } from "@/components/Lost";
import { stringsFor } from "@/strings";

/** For a page that broke down. What broke it may still be in its memory, so it is loaded anew. */
export default function Broken() {
  const locale = useParams().locale === "ar" ? "ar" : "en";
  return (
    <Lost says="broken" locales={[locale]}>
      <button type="button" onClick={() => location.reload()}>
        {stringsFor(locale).trouble.reload}
      </button>
    </Lost>
  );
}
