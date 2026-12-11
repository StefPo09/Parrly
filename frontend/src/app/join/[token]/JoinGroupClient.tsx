"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { formatMoney, parrlyApi, type ParrlyGroup } from "@/lib/parrly";

export default function JoinGroupClient({ token }: { token: string }) {
  const router = useRouter();
  const [group, setGroup] = useState<ParrlyGroup | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.resolve()
      .then(() => parrlyApi.getInvite(token))
      .then(setGroup)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "This invite link is invalid.");
      })
      .finally(() => setLoading(false));
  }, [token]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setJoining(true);
    try {
      const result = await parrlyApi.joinInvite(token, displayName);
      window.localStorage.setItem(`parrly.access.${result.group_id}`, result.access_token);
      window.localStorage.setItem("parrly.groupId", result.group_id);
      router.replace("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to join this group.");
      setJoining(false);
    }
  }

  return (
    <main className="invite-shell grid place-items-center px-5 py-10" data-accent={group?.accent_color ?? "forest"}>
      <section className="surface-panel w-full max-w-[500px] rounded-[26px] p-6 sm:p-9">
        <Link className="flex items-center gap-2 text-lg font-black tracking-[-0.04em]" href="/">
          <span className="accent-fill grid h-8 w-8 place-items-center rounded-full text-sm">P</span>
          parrly
        </Link>

        {loading ? (
          <p className="mt-10 text-sm font-semibold text-[#74776d]">Loading invite…</p>
        ) : group ? (
          <>
            <p className="accent-ink mt-10 text-xs font-bold uppercase tracking-[0.14em]">You’re invited</p>
            <h1 className="mt-2 text-3xl font-black tracking-[-0.05em]">{group.name}</h1>
            <p className="mt-2 text-sm text-[#74776d]">
              {group.members.length} {group.members.length === 1 ? "member" : "members"} · {group.base_currency}
            </p>
            <div className="surface-muted mt-5 rounded-2xl p-4">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#85887d]">Group spending so far</p>
              <p className="money-amount mt-1 text-2xl font-black">{formatMoney(group.total_spent_minor, group.base_currency)}</p>
            </div>

            {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ec] px-4 py-3 text-sm font-semibold text-[#9b422e]">{error}</p>}

            <form onSubmit={join} className="mt-6">
              <label htmlFor="join-name" className="text-sm font-bold">What should we call you?</label>
              <input id="join-name" required minLength={1} maxLength={80} autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Your name" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />
              <button disabled={joining} className="accent-action mt-4 w-full rounded-full px-5 py-3.5 text-sm font-bold disabled:opacity-60">
                {joining ? "Joining…" : "Join group"}
              </button>
              <p className="mt-3 text-center text-xs leading-5 text-[#85887d]">No account needed. You’ll join as a guest and can start logging shared expenses.</p>
            </form>
          </>
        ) : (
          <>
            <p className="mt-10 text-xs font-bold uppercase tracking-[0.14em] text-[#d26348]">Invite unavailable</p>
            <h1 className="mt-2 text-3xl font-black tracking-[-0.05em]">This link doesn’t work.</h1>
            <p role="alert" className="mt-3 text-sm text-[#74776d]">{error || "The group may have been removed or the invite link is incorrect."}</p>
            <Link href="/" className="mt-6 inline-block rounded-full border border-[#dfe1da] px-5 py-3 text-sm font-bold">Go to Parrly</Link>
          </>
        )}
      </section>
    </main>
  );
}
