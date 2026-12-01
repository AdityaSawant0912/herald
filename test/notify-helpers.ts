import { createHerald, defineEvent } from "../src/index.js";
import type { ResolveAddress, ResolvePreferences } from "../src/index.js";
import { memoryStore } from "../src/memory.js";
import { inboxChannel, textChannel } from "./helpers.js";

export function memoryStoreForTests(
  opts: { resolvePreferences?: ResolvePreferences; resolveAddress?: ResolveAddress } = {},
) {
  const store = memoryStore();
  const herald = createHerald({
    store,
    channels: { slack: textChannel, inapp: inboxChannel },
    events: {
      "lead.created": defineEvent<{ leadId: string; name: string }>()({
        channels: ["slack", "inapp"],
        templates: {
          slack: (p) => ({ text: p.name }),
          inapp: (p) => ({ title: "New lead", body: p.name }),
        },
      }),
    },
    ...opts,
  });
  return { herald, store };
}
