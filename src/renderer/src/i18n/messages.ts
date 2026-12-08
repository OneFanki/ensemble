import { enBrowser } from "./en/browser";
import { enCore } from "./en/core";
import { enSettings } from "./en/settings";
import { enWorkspace } from "./en/workspace";
import { zhBrowser } from "./zh/browser";
import { zhCore } from "./zh/core";
import { zhSettings } from "./zh/settings";
import { zhWorkspace } from "./zh/workspace";

/**
 * Every user-visible string, in both languages.
 *
 * Kept in its own module so it can be compiled — and checked — without pulling
 * in the vue-i18n runtime or the DOM. A message containing a literal brace pair
 * fails to compile, so tests/i18n.test.ts runs every string through the
 * compiler; that check needs the data, not the app.
 */
export const messages = {
  zh: {
    app: {
      ...zhCore,
      ...zhWorkspace,
      ...zhSettings,
      ...zhBrowser,
    },
  },
  en: {
    app: {
      ...enCore,
      ...enWorkspace,
      ...enSettings,
      ...enBrowser,
    },
  },
} as const;

export type Locale = keyof typeof messages;
