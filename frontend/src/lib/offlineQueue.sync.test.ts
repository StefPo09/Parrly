import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";

import {
  discardBlockedOfflineMutation,
  getOfflineSyncState,
  queueOfflineMutation,
  syncOfflineMutations,
} from "./offlineQueue";

test("offline mutations replay with group credentials and retain conflicts for retry", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const storage = new Map<string, string>([["parrly.access.group-1", "group-secret"]]);
  const fakeWindow = new EventTarget() as EventTarget & {
    localStorage: { getItem: (key: string) => string | null };
  };
  fakeWindow.localStorage = { getItem: (key) => storage.get(key) ?? null };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: fakeWindow,
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: true },
  });

  const receivedHeaders: string[] = [];
  let responseStatus = 200;
  globalThis.fetch = async (_input, init) => {
    receivedHeaders.push(new Headers(init?.headers).get("Authorization") ?? "");
    return new Response(
      JSON.stringify(responseStatus === 409 ? { detail: "The note changed since it was loaded." } : {}),
      { status: responseStatus },
    );
  };

  try {
    const body = JSON.stringify({
      title: "Check-in",
      body: "Lockbox code",
      client_id: "37e0cc43-f43d-4c54-a90a-6191a72a0ea5",
    });
    await queueOfflineMutation("/api/groups/group-1/notes", "POST", body);
    const synced = await syncOfflineMutations();
    assert.equal(synced.pending, 0);
    assert.deepEqual(receivedHeaders, ["Bearer group-secret"]);

    await queueOfflineMutation(
      "/api/groups/group-1/notes/note-1?expected_version=1",
      "PATCH",
      JSON.stringify({ title: "Updated", expected_version: 1 }),
    );
    await queueOfflineMutation(
      "/api/groups/group-1/notes",
      "POST",
      JSON.stringify({
        title: "Next note",
        body: "Following change",
        client_id: "bdcfec3f-c93d-46c0-a116-82485d9b21bd",
      }),
    );
    responseStatus = 409;
    const conflict = await syncOfflineMutations();
    assert.equal(conflict.pending, 2);
    assert.ok(conflict.blockedMutationId);
    assert.match(conflict.error ?? "", /changed since/i);

    responseStatus = 200;
    const fetchesBeforeRetry = receivedHeaders.length;
    const held = await syncOfflineMutations();
    assert.equal(held.pending, 2);
    assert.equal(receivedHeaders.length, fetchesBeforeRetry);

    await discardBlockedOfflineMutation(conflict.blockedMutationId!);
    const retried = await syncOfflineMutations();
    assert.equal(retried.pending, 0);
    assert.equal((await getOfflineSyncState()).pending, 0);
    assert.deepEqual(receivedHeaders, [
      "Bearer group-secret",
      "Bearer group-secret",
      "Bearer group-secret",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, "navigator");
    }
  }
});
