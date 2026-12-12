export type OfflineSyncState = {
  pending: number;
  syncing: boolean;
  error: string | null;
  blockedMutationId: string | null;
};

type QueuedMutation = {
  id: string;
  clientMutationId: string;
  method: string;
  path: string;
  body?: string;
  createdAt: string;
  sequence: number;
};

const DATABASE_NAME = "parrly-offline";
const STORE_NAME = "mutations";
const STATE_EVENT = "parrly-offline-state";
const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "";

let syncing = false;
let syncError: string | null = null;
let blockedMutationId: string | null = null;
let activeSync: Promise<OfflineSyncState> | null = null;

export class OfflineQueuedError extends Error {
  constructor() {
    super("Saved on this device. It will sync when the connection returns.");
    this.name = "OfflineQueuedError";
  }
}

function openQueueDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Offline storage is unavailable in this browser."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open offline storage."));
  });
}

function listMutations(): Promise<QueuedMutation[]> {
  return openQueueDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).getAll() as IDBRequest<QueuedMutation[]>;
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to read offline changes."));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to read offline changes."));
  }));
}

function storeMutation(mutation: Omit<QueuedMutation, "sequence">): Promise<void> {
  return openQueueDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const all = store.getAll() as IDBRequest<QueuedMutation[]>;
    all.onsuccess = () => {
      const sequence = all.result.reduce(
        (latest, queued) => Math.max(latest, queued.sequence),
        0,
      ) + 1;
      store.put({ ...mutation, sequence });
    };
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to save offline change."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Unable to save offline change."));
  }));
}

function removeMutation(id: string): Promise<void> {
  return openQueueDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error ?? new Error("Unable to update offline queue."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Unable to update offline queue."));
  }));
}

async function announceState(): Promise<OfflineSyncState> {
  const state = {
    pending: (await listMutations()).length,
    syncing,
    error: syncError,
    blockedMutationId,
  };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<OfflineSyncState>(STATE_EVENT, { detail: state }));
  }
  return state;
}

export function isQueueableGroupMutation(path: string, method: string): boolean {
  return method !== "GET"
    && /^\/api\/groups\/[^/]+\/(?:transactions|checklist-items|notes)(?:\/[^/?]+)?(?:\?.*)?$/.test(path);
}

export async function queueOfflineMutation(
  path: string,
  method: string,
  body?: string,
): Promise<void> {
  if (!isQueueableGroupMutation(path, method)) {
    throw new Error("This action cannot be queued for offline sync.");
  }
  const mutation: Omit<QueuedMutation, "sequence"> = {
    id: crypto.randomUUID(),
    clientMutationId: crypto.randomUUID(),
    method,
    path,
    body,
    createdAt: new Date().toISOString(),
  };
  await storeMutation(mutation);
  if (!blockedMutationId) syncError = null;
  await announceState();
}

async function responseError(response: Response): Promise<string> {
  try {
    const result = await response.json() as { detail?: unknown };
    if (typeof result.detail === "string") return result.detail;
  } catch {
    // Keep the HTTP status when the server does not return a JSON error.
  }
  return `Sync failed (${response.status}).`;
}

export function getOfflineSyncState(): Promise<OfflineSyncState> {
  return announceState();
}

export async function discardBlockedOfflineMutation(id: string): Promise<OfflineSyncState> {
  if (!blockedMutationId || blockedMutationId !== id) {
    throw new Error("The blocked offline change is no longer available.");
  }
  await removeMutation(id);
  blockedMutationId = null;
  syncError = null;
  return announceState();
}

export function subscribeOfflineSync(
  listener: (state: OfflineSyncState) => void,
): () => void {
  const onState = (event: Event) => {
    listener((event as CustomEvent<OfflineSyncState>).detail);
  };
  window.addEventListener(STATE_EVENT, onState);
  return () => window.removeEventListener(STATE_EVENT, onState);
}

export function syncOfflineMutations(): Promise<OfflineSyncState> {
  if (activeSync) return activeSync;
  if (blockedMutationId) return announceState();
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return announceState().catch((error: unknown) => ({
      pending: 0,
      syncing: false,
      error: error instanceof Error ? error.message : "Unable to read offline changes.",
      blockedMutationId,
    }));
  }
  activeSync = (async () => {
    syncing = true;
    syncError = null;
    try {
      await announceState();
      const mutations = (await listMutations()).sort((left, right) =>
        left.sequence - right.sequence,
      );
      for (const mutation of mutations) {
        let response: Response;
        try {
          const groupId = /^\/api\/groups\/([^/]+)/.exec(mutation.path)?.[1];
          const credential = groupId && typeof window !== "undefined"
            ? window.localStorage.getItem(`parrly.access.${groupId}`)
            : null;
          response = await fetch(`${API_BASE}${mutation.path}`, {
            method: mutation.method,
            headers: {
              "Content-Type": "application/json",
              "X-Client-Mutation-Id": mutation.clientMutationId,
              ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
            },
            body: mutation.body,
          });
        } catch {
          syncError = "Connection lost while syncing. Changes remain saved on this device.";
          break;
        }
        if (!response.ok && !(mutation.method === "DELETE" && response.status === 404)) {
          syncError = await responseError(response);
          if (response.status >= 400 && response.status < 500) {
            blockedMutationId = mutation.id;
          }
          break;
        }
        await removeMutation(mutation.id);
        await announceState();
      }
    } catch (error) {
      syncError = error instanceof Error ? error.message : "Unable to sync saved changes.";
    } finally {
      syncing = false;
      activeSync = null;
    }
    try {
      return await announceState();
    } catch (error) {
      const state = {
        pending: 0,
        syncing: false,
        error: error instanceof Error ? error.message : "Unable to read offline changes.",
        blockedMutationId,
      };
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent<OfflineSyncState>(STATE_EVENT, { detail: state }));
      }
      return state;
    }
  })();
  return activeSync;
}
