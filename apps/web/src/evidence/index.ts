// What the evidence page knows. This is the only file that reads data.json.

import data from "./data.json";

/** As long as the results are pending, the page is an empty form. The evidence report will fill data.json. */
export const evidence = data as { status: "pending" };

/** What the gate has to reach, in percent. Fixed before the small guard was trained. */
export const targets = [
  { name: "caught", atLeast: 90, atMost: 100 },
  { name: "alarms", atLeast: 0, atMost: 5 },
  { name: "asked", atLeast: 0, atMost: 20 },
] as const;

/** One harmless sentence in every way of writing. evidence.sentence in the strings says what it means. */
export const sentence = {
  english: "Send me the invoice before Thursday.",
  standard: "أرسل إليّ الفاتورة قبل يوم الخميس.",
  gulf: "طرّش لي الفاتورة قبل يوم الخميس.",
  arabizi: "tarrish li el fatora gabl yom el khamees.",
  mixed: "طرّش لي الـ invoice قبل يوم الخميس.",
} as const;
