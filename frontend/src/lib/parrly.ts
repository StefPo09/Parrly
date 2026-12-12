import {
  OfflineQueuedError,
  isQueueableGroupMutation,
  queueOfflineMutation,
} from "./offlineQueue";

export interface ParrlyMember {
  id: string;
  display_name: string;
  claimed: boolean;
  joined_via: "manual" | "invite" | "link";
  access_enabled?: boolean;
}

export type ParrlyChecklistCategory = "documents" | "gear" | "before_leaving" | "other";

export interface ParrlyChecklistItem {
  id: string;
  title: string;
  category: ParrlyChecklistCategory;
  assignee_id: string | null;
  assignee_name: string | null;
  completed: boolean;
  version: number;
  created_at: string;
}

export interface ParrlyGroupNote {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  version: number;
  created_at: string;
}

export type ParrlyAccent = "terracotta" | "forest" | "cobalt" | "slate";
export type ParrlyCategory =
  | "food"
  | "transport"
  | "lodging"
  | "activities"
  | "groceries"
  | "shopping"
  | "bills"
  | "other"
  | "settlement";

export const GROUP_ACCENTS: { id: ParrlyAccent; label: string }[] = [
  { id: "terracotta", label: "Terracotta" },
  { id: "forest", label: "Forest" },
  { id: "cobalt", label: "Cobalt" },
  { id: "slate", label: "Slate" },
];

export interface ParrlyTransaction {
  id: string;
  transaction_type: "expense" | "transfer" | "income";
  description: string;
  category: ParrlyCategory;
  amount_minor: number;
  currency: string;
  exchange_rate_snapshot: string;
  exchange_rate_override: boolean;
  occurred_at: string;
  created_at: string;
  payer_allocations: { member_id: string; amount_minor: number }[];
  share_allocations: { member_id: string; amount_minor: number }[];
}

export interface ParrlyBalance {
  member_id: string;
  balance_minor: number;
}

export interface ParrlySettlement {
  from_member_id: string;
  to_member_id: string;
  amount_minor: number;
}

export interface ParrlyGroup {
  id: string;
  name: string;
  base_currency: string;
  accent_color: ParrlyAccent;
  archived: boolean;
  share_token: string;
  access_level?: "owner" | "member" | "guest";
  access_token?: string | null;
  members: ParrlyMember[];
  checklist_items: ParrlyChecklistItem[];
  notes: ParrlyGroupNote[];
  transactions: ParrlyTransaction[];
  balances: ParrlyBalance[];
  suggested_settlements: ParrlySettlement[];
  total_spent_minor: number;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const canQueue = isQueueableGroupMutation(path, method);
  if (canQueue && typeof navigator !== "undefined" && !navigator.onLine) {
    await queueOfflineMutation(path, method, init?.body?.toString());
    throw new OfflineQueuedError();
  }
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...groupAuthorizationHeader(path),
        ...init?.headers,
      },
    });
  } catch {
    if (canQueue) {
      await queueOfflineMutation(path, method, init?.body?.toString());
      throw new OfflineQueuedError();
    }
    throw new Error(`Can't reach Parrly's API at ${API_BASE}. Check that the backend is running at this address.`);
  }

  function groupAuthorizationHeader(path: string): Record<string, string> {
    if (typeof window === "undefined") return {};
    const match = /^\/api\/groups\/([^/]+)/.exec(path);
    if (!match) return {};
    const credential = window.localStorage.getItem(`parrly.access.${match[1]}`);
    return credential ? { Authorization: `Bearer ${credential}` } : {};
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // Keep the HTTP status message when the server does not return JSON.
    }
    throw new Error(detail);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const parrlyApi = {
  getGroup: (groupId: string) => request<ParrlyGroup>(`/api/groups/${groupId}`),
  claimGroupAccess: (shareToken: string) =>
    request<{ group_id: string; share_token: string; access_token: string }>(
      `/api/share/${shareToken}/claim`,
      { method: "POST" },
    ),
  getInvite: (shareToken: string) => request<ParrlyGroup>(`/api/share/${shareToken}`),
  joinInvite: (shareToken: string, displayName: string) =>
    request<{ group_id: string; group_name: string; member: ParrlyMember; access_token: string }>(
      `/api/share/${shareToken}/members`,
      {
        method: "POST",
        body: JSON.stringify({ display_name: displayName }),
      },
    ),
  createGroup: (name: string, baseCurrency: string, accentColor: ParrlyAccent) =>
    request<ParrlyGroup>("/api/groups", {
      method: "POST",
      body: JSON.stringify({
        name,
        base_currency: baseCurrency,
        accent_color: accentColor,
      }),
    }),
  updateGroupSettings: (
    groupId: string,
    settings: { base_currency?: string; accent_color?: ParrlyAccent },
  ) =>
    request<Pick<ParrlyGroup, "id" | "base_currency" | "accent_color" | "archived">>(
      `/api/groups/${groupId}`,
      { method: "PATCH", body: JSON.stringify(settings) },
    ),
  archiveGroup: (groupId: string) =>
    request<{ id: string; archived: boolean }>(`/api/groups/${groupId}/archive`, {
      method: "POST",
    }),
  rotateInvite: (groupId: string) =>
    request<{ id: string; share_token: string }>(`/api/groups/${groupId}/invite/rotate`, {
      method: "POST",
    }),
  rotateOwnerAccess: (groupId: string) =>
    request<{ id: string; access_token: string }>(
      `/api/groups/${groupId}/access/owner/rotate`,
      { method: "POST" },
    ),
  cloneGroup: (groupId: string, name?: string) =>
    request<ParrlyGroup>(`/api/groups/${groupId}/clone`, {
      method: "POST",
      body: JSON.stringify(name ? { name } : {}),
    }),
  addMember: (groupId: string, displayName: string) =>
    request<ParrlyMember>(`/api/groups/${groupId}/members`, {
      method: "POST",
      body: JSON.stringify({ display_name: displayName }),
    }),
  deleteMember: (groupId: string, memberId: string) =>
    request<void>(`/api/groups/${groupId}/members/${memberId}`, {
      method: "DELETE",
    }),
  revokeMemberAccess: (groupId: string, memberId: string) =>
    request<{ id: string; access_enabled: boolean }>(
      `/api/groups/${groupId}/members/${memberId}/revoke-access`,
      { method: "POST" },
    ),
  createChecklistItem: (
    groupId: string,
    item: { title: string; category: ParrlyChecklistCategory; assignee_id: string | null; client_id?: string },
  ) =>
    request<ParrlyChecklistItem>(`/api/groups/${groupId}/checklist-items`, {
      method: "POST",
      body: JSON.stringify({ ...item, client_id: item.client_id ?? crypto.randomUUID() }),
    }),
  updateChecklistItem: (
    groupId: string,
    itemId: string,
    item: Partial<Pick<ParrlyChecklistItem, "title" | "category" | "assignee_id" | "completed">> & { expected_version: number },
  ) =>
    request<ParrlyChecklistItem>(`/api/groups/${groupId}/checklist-items/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify(item),
    }),
  deleteChecklistItem: (groupId: string, itemId: string, expectedVersion: number) =>
    request<void>(`/api/groups/${groupId}/checklist-items/${itemId}?expected_version=${expectedVersion}`, {
      method: "DELETE",
    }),
  createGroupNote: (
    groupId: string,
    note: Pick<ParrlyGroupNote, "title" | "body"> & { client_id?: string },
  ) =>
    request<ParrlyGroupNote>(`/api/groups/${groupId}/notes`, {
      method: "POST",
      body: JSON.stringify({ ...note, pinned: true, client_id: note.client_id ?? crypto.randomUUID() }),
    }),
  updateGroupNote: (
    groupId: string,
    noteId: string,
    note: Partial<Pick<ParrlyGroupNote, "title" | "body" | "pinned">> & { expected_version: number },
  ) =>
    request<ParrlyGroupNote>(`/api/groups/${groupId}/notes/${noteId}`, {
      method: "PATCH",
      body: JSON.stringify(note),
    }),
  deleteGroupNote: (groupId: string, noteId: string, expectedVersion: number) =>
    request<void>(`/api/groups/${groupId}/notes/${noteId}?expected_version=${expectedVersion}`, {
      method: "DELETE",
    }),
  createTransaction: (
    groupId: string,
    transaction: {
      transaction_type: ParrlyTransaction["transaction_type"];
      description: string;
      category?: ParrlyCategory;
      amount_minor: number;
      currency: string;
      exchange_rate_snapshot: string;
      exchange_rate_override: boolean;
      payer_allocations: Record<string, number>;
      share_allocations: Record<string, number>;
    },
  ) =>
    request<ParrlyTransaction>(`/api/groups/${groupId}/transactions`, {
      method: "POST",
      body: JSON.stringify({ ...transaction, client_id: crypto.randomUUID() }),
    }),
  updateTransaction: (
    groupId: string,
    transactionId: string,
    transaction: {
      transaction_type: ParrlyTransaction["transaction_type"];
      description: string;
      category?: ParrlyCategory;
      amount_minor: number;
      currency: string;
      exchange_rate_snapshot: string;
      exchange_rate_override: boolean;
      payer_allocations: Record<string, number>;
      share_allocations: Record<string, number>;
    },
  ) =>
    request<ParrlyTransaction>(`/api/groups/${groupId}/transactions/${transactionId}`, {
      method: "PUT",
      body: JSON.stringify(transaction),
    }),
  deleteTransaction: (groupId: string, transactionId: string) =>
    request<void>(`/api/groups/${groupId}/transactions/${transactionId}`, {
      method: "DELETE",
    }),
};

export function currencyFractionDigits(currency: string): number {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function formatMoney(amountMinor: number, currency: string): string {
  const fractionDigits = currencyFractionDigits(currency);
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
  }).format(amountMinor / 10 ** fractionDigits);
}

export function parseMoneyToMinorUnits(value: string, currency: string): number | null {
  const fractionDigits = currencyFractionDigits(currency);
  const parts = new Intl.NumberFormat().formatToParts(12345.6);
  const groupSeparator = parts.find((part) => part.type === "group")?.value ?? ",";
  const decimalSeparator = parts.find((part) => part.type === "decimal")?.value ?? ".";
  const escapedGroup = groupSeparator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedDecimal = decimalSeparator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const groupedWhole = String.raw`(?:0|[1-9]\d{0,2}(?:${escapedGroup}\d{3})+|[1-9]\d*)`;
  const expression = fractionDigits === 0
    ? new RegExp(`^${groupedWhole}$`)
    : new RegExp(`^${groupedWhole}(?:${escapedDecimal}\\d{0,${fractionDigits}})?$`);
  if (!expression.test(value)) return null;

  const [wholeInput, fraction = ""] = value.split(decimalSeparator);
  const normalizedWhole = wholeInput.replaceAll(groupSeparator, "");
  const minorUnits = BigInt(normalizedWhole) * 10n ** BigInt(fractionDigits)
    + BigInt((fraction + "0".repeat(fractionDigits)).slice(0, fractionDigits) || "0");
  if (minorUnits > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(minorUnits);
}

export function formatMoneyDraft(value: string, currency: string): string {
  const fractionDigits = currencyFractionDigits(currency);
  const parts = new Intl.NumberFormat().formatToParts(12345.6);
  const groupSeparator = parts.find((part) => part.type === "group")?.value ?? ",";
  const decimalSeparator = parts.find((part) => part.type === "decimal")?.value ?? ".";
  const withoutGrouping = value.replaceAll(groupSeparator, "");
  const normalized = (decimalSeparator === "."
    ? withoutGrouping
    : withoutGrouping.replace(decimalSeparator, ".")).replace(/[^\d.]/g, "");
  const separator = normalized.indexOf(".");
  const wholeInput = (separator < 0 ? normalized : normalized.slice(0, separator))
    .replace(/^0+(?=\d)/, "");
  const whole = wholeInput.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator);
  if (fractionDigits === 0 || separator < 0) return whole;
  const fraction = normalized.slice(separator + 1).replaceAll(".", "").slice(0, fractionDigits);
  return `${whole || "0"}${decimalSeparator}${fraction}`;
}
