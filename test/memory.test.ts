import { memoryStore } from "../src/memory.js";
import { runStoreContract } from "../src/testing/index.js";

runStoreContract({
  name: "memory",
  create: async () => ({ store: memoryStore() }),
});
