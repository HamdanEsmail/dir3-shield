"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** False in the HTML that arrives, true once the page's script runs. Until then a press or a word would be lost. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);
