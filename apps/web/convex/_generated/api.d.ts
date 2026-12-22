/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as budget from "../budget.js";
import type * as crons from "../crons.js";
import type * as guard from "../guard.js";
import type * as health from "../health.js";
import type * as links from "../links.js";
import type * as model from "../model.js";
import type * as record from "../record.js";
import type * as running from "../running.js";
import type * as runs from "../runs.js";
import type * as scenes from "../scenes.js";
import type * as sessions from "../sessions.js";
import type * as tryIt from "../tryIt.js";
import type * as view from "../view.js";
import type * as visitor from "../visitor.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  budget: typeof budget;
  crons: typeof crons;
  guard: typeof guard;
  health: typeof health;
  links: typeof links;
  model: typeof model;
  record: typeof record;
  running: typeof running;
  runs: typeof runs;
  scenes: typeof scenes;
  sessions: typeof sessions;
  tryIt: typeof tryIt;
  view: typeof view;
  visitor: typeof visitor;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
