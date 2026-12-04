---
title: inbox
description: Read and update a recipient's in-app inbox.
sidebar:
  order: 5
---

```ts
herald.inbox.list(query: InboxQuery): Promise<InboxPage>
herald.inbox.markRead(recipientId: string, ids: readonly string[]): Promise<void>
herald.inbox.unreadCount(recipientId: string): Promise<number>
herald.inbox.markAllRead(recipientId: string): Promise<number>
```

:::caution
Take `recipientId` from your authenticated session, never from the request. Herald trusts whatever id you pass. A missing or empty `recipientId` (say, `user?.id` with no session) throws `invalid_targets` rather than reading as an empty inbox.
:::

## list

```ts
interface InboxQuery {
  recipientId: string;
  unreadOnly?: boolean;
  limit?: number;   // default 50
  cursor?: string;  // the previous page's nextCursor
}

interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
}

interface InboxItem {
  id: string;
  recipientId: string;
  notificationId: string;
  title: string;
  body: string;
  data?: unknown;    // from the template; absent when the template set none
  createdAt: Date;
  readAt: Date | null;
}
```

Newest first, paginated by cursor (stable under concurrent inserts, no offsets).

## markRead

Marks the given items read. Ids that belong to another recipient, or that are already read, are ignored.

## unreadCount

The number of unread items: the bell badge.

## markAllRead

Marks every unread item of the recipient read and returns how many changed.

See [In-app](/docs/channels/in-app/) for the full setup.
