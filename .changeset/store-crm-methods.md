---
"@useherald/core": minor
---

Store contract for the CRM: `listDeliveries`, `retryDelivery`, `cancel({ subject })`, `purge`, `inboxUnreadCount`, `inboxMarkAllRead`. Notifications gain an optional `subject`; deliveries gain a `cancelled` status. Breaking for any `Store` written against 0.1.0: all new methods are required.
