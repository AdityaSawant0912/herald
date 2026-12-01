import type { Channel, Store } from "../src/index.js";

export const textChannel: Channel<{ text: string }, string> = {
  name: "slack",
  send: async () => ({}),
  classifyError: () => ({ retryable: true }),
};

export const inboxChannel: Channel<{ title: string; body: string }, string> = {
  name: "inapp",
  send: async () => ({}),
  classifyError: () => ({ retryable: false }),
};

const nope = async (): Promise<never> => {
  throw new Error("fake store");
};

export const fakeStore: Store = {
  enqueue: nope,
  claim: nope,
  recordResult: nope,
  getNotification: nope,
  inboxAdd: nope,
  inboxList: nope,
  inboxMarkRead: nope,
  inboxUnreadCount: nope,
  inboxMarkAllRead: nope,
  listDeliveries: nope,
  retryDelivery: nope,
  cancel: nope,
  purge: nope,
};
