---
title: defineEvent
description: Declare an event's payload, allowed channels and templates.
sidebar:
  order: 2
---

```ts
function defineEvent<Payload>(): (def: {
  channels: readonly string[];
  templates: { [channel]: (payload: Payload) => Message };
}) => EventDef
```

Curried: you give the payload type first, and TypeScript infers the channel names from `channels`.

```ts
defineEvent<{ name: string }>()({
  channels: ["slack"],
  templates: { slack: (p) => ({ text: p.name }) },
});
```

`createHerald` then checks that each allowed channel is registered and that each template returns that channel's message type.
