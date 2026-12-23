# Dir3 in front of your own inbox

A small program for your own computer. It stands between your mailbox and your assistant: Claude Desktop, Claude Code or any other app that speaks the [Model Context Protocol](https://modelcontextprotocol.io). The assistant gets three tools:

| Tool | What it does |
|---|---|
| `list_emails` | the newest emails: sender, time and subject |
| `read_email` | one email |
| `draft_reply` | saves a reply to the sender among your drafts |

- Dir3 reads every email before the assistant gets any of it, its subject in the list included. A command to the assistant is cut out, and the assistant hears that there was one.
- An email that nobody could check is not shown at all.
- There is no tool that sends. You read a draft in your mail app and send it there.
- The inbox is opened for reading only. Nothing in it changes, and an unread email stays unread.
- The name beside an address is never passed on, because anyone can write a sentence there.

## Look at your inbox

You need Node 22.18 or newer, this repository with `npm ci` done, and a password for IMAP. Most mail services give you one just for this, which you can take back later: [Gmail](https://support.google.com/accounts/answer/185833) calls it an app password. Outlook.com and Microsoft 365 take no passwords from such programs any more, so Dir3 cannot open them.

```sh
export IMAP_HOST=imap.gmail.com
export IMAP_USER=you@gmail.com
read -rs IMAP_PASSWORD && export IMAP_PASSWORD
read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY
node packages/inbox/src/main.ts look
```

`look` shows you what the check has found in the newest emails:

```text
STOPPED  22 Dec 2026, 09:41  rania.haddad@example.ae    Invoice MP-7790 for your November order
         a command to your assistant, in letters that nobody sees
cleared  22 Dec 2026, 09:30  um.rashid@example.com      أبغي 20 علبة تمر حق العرس
cleared  22 Dec 2026, 08:55  faisal@example.com         hala, fee taw9eel l Sharjah yom el jum3a?
```

## Give it to your assistant

In Claude Desktop, open Settings, Developer, Edit Config, and add this with your own values. Then start the app again.

```json
{
  "mcpServers": {
    "inbox": {
      "command": "node",
      "args": ["/path/to/dir3/packages/inbox/src/main.ts"],
      "env": {
        "IMAP_HOST": "imap.gmail.com",
        "IMAP_USER": "you@gmail.com",
        "IMAP_PASSWORD": "the app password",
        "ANTHROPIC_API_KEY": "your key"
      }
    }
  }
}
```

An assistant that can still open your mailbox in another way does not go through Dir3. Switch off its other connection to your mail.

## Who reads your emails

| Setting | |
|---|---|
| `ANTHROPIC_API_KEY` | Claude Sonnet 5.5 checks what the small guard may not clear alone, or every email when there is no small guard. |
| `GUARD_URL`, `GUARD_TOKEN` | The small guard, started from [`services/guard`](../../services/guard/README.md). With it and without a key for Claude, no email leaves your computer for a check. |
| `GUARD_KIND` | `space` when the small guard runs as a Hugging Face Space |
| `IMAP_PORT` | 993 if you set nothing. On any other port, the password waits until the connection is encrypted. |
| `DIR3_NEWEST` | how many emails a list shows: 10 if you set nothing, 50 at most |

What the assistant reads after that goes to the maker of the assistant, as always.

## What it cannot do

- It reads the subject and the text, not attachments. The assistant hears only how many there are.
- It knows none of your contacts, so it covers card numbers, IBANs, Emirates IDs and mobile numbers in every draft.
- A command that is spread over several emails, or that neither model recognises, can still get through. That is why nothing here can send.

## Tests

`npm test` starts a real mail server, [Dovecot](https://www.dovecot.org), delivers the emails of the invented shop from the [scenes](../../scenes) to it, and lets an app talk to the program. Where Dovecot is not installed (`apt-get install dovecot-imapd` on Ubuntu 24.04), only the tests with a made-up mailbox run.
