import assert from "node:assert/strict";
import test from "node:test";

import { parrlyApi } from "./parrly";

test("group API calls attach the group-scoped browser credential", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let authorization: string | null = null;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => key === "parrly.access.group-1" ? "secret-token" : null,
      },
    },
  });
  globalThis.fetch = async (_input, init) => {
    authorization = new Headers(init?.headers).get("Authorization");
    return new Response(JSON.stringify({ id: "group-1" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await parrlyApi.getGroup("group-1");
    assert.equal(authorization, "Bearer secret-token");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
});
