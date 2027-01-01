# @dreamteamer/conversations

A **Conversation** is what happens between people, one record each: a call, a chat, a mail thread. With
[`@dreamteamer/notes`](../notes) it also lists the recordings, transcripts and thoughts that belong to it.

```bash
npm install @dreamteamer/conversations
npx dreamteamer compile
npx dreamteamer add conversations --name "Northwind pricing" --channel phone
```

It stands alone. `participants` can point at `@dreamteamer/users` and `@dreamteamer/contacts`, and `project` at
`@dreamteamer/projects`, once those are installed.

## Calls from a calendar

`dt conversations calls` turns Google Calendar events, as JSON, into calls. It reads what you hand it and never the network,
so any reader works. With `@dreamteamer/connectors-google-workspace` set up:

```bash
npx dt-google-calendar events you@northwind.example primary 2031-03-01T00:00:00Z 2031-03-08T00:00:00Z --show-deleted \
  | npx dreamteamer conversations calls --from-events - --calendar work
```

Piped like this, the invite's addresses are in no file. That connector depends on `@dreamteamer/meetings`; in a workspace
without it, list `modules/connectors-google-workspace` in `dreamteamer.disable`, and its program still runs.

- Each event is one call, found again by the event's id. Run it as often as you like: the second time writes nothing.
- The calendar owns a call's times and its invite. A name, a status or a person **you** changed is kept.
- A cancelled event closes its call and removes nothing. Pass `--show-deleted` to the reader, or a cancellation is not seen.
- Not a call, and left out: an all-day entry, a working location, an absence, focus time, a birthday, something imported
  from mail, an event you declined, and one with nobody else on it.
- People are linked by email address when they have a record. Nobody is made a contact, and somebody you added or took off
  yourself stays that way.
- An event on two calendars belongs to the one it was read from first, by the name you gave with `--calendar`. So keep that
  name from one read to the next, or leave it out.

It prints counts, never a title or an address. The collection is `sensitive`, so it stays out of exports that honour that.
