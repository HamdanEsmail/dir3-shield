// Only for pages that are made on the server: the scenes bring all of their emails with them.

import { contacts, inbox, scene1 } from "@dir3/scenes";
import type { Names } from "./chain";

const emails = [scene1.email, ...inbox].map(({ id, subject, meaning }) => [id, meaning ?? { en: subject, ar: subject }]);

/** What the emails and the addresses in a record are called. */
export const names: Names = {
  emails: Object.fromEntries(emails),
  contacts: Object.fromEntries(contacts.map(({ address, name }) => [address, name])),
};
