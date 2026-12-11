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
      window.localStorage.setItem("parrly.groupId", result.group_id);
      router.replace("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to join this group.");
      setJoining(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f7f8f5] px-5 py-10 text-[#171813]">
      <section className="w-full max-w-[500px] rounded-[26px] border border-[#e1e3dc] bg-white p-6 shadow-[0_18px_60px_rgba(47,55,43,.08)] sm:p-9">
        <Link className="flex items-center gap-2 text-lg font-black tracking-[-0.04em]" href="/">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-[#235c52] text-sm text-white">P</span>
          parrly
        </Link>

        {loading ? (
          <p className="mt-10 text-sm font-semibold text-[#74776d]">Loading invite…</p>
        ) : group ? (
          <>
            <p className="mt-10 text-xs font-bold uppercase tracking-[0.14em] text-[#3d665d]">You’re invited</p>
            <h1 className="mt-2 text-3xl font-black tracking-[-0.05em]">{group.name}</h1>
            <p className="mt-2 text-sm text-[#74776d]">
              {group.members.length} {group.members.length === 1 ? "member" : "members"} · {group.base_currency}
            </p>
            <div className="mt-5 rounded-2xl bg-[#f3f4ef] p-4">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#85887d]">Group spending so far</p>
              <p className="money-amount mt-1 text-2xl font-black">{formatMoney(group.total_spent_minor, group.base_currency)}</p>
            </div>

            {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ec] px-4 py-3 text-sm font-semibold text-[#9b422e]">{error}</p>}

            <form onSubmit={join} className="mt-6">
              <label htmlFor="join-name" className="text-sm font-bold">What should we call you?</label>
              <input id="join-name" required minLength={1} maxLength={80} autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Your name" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[#235c52]" />
              <button disabled={joining} className="mt-4 w-full rounded-full bg-[#235c52] px-5 py-3.5 text-sm font-bold text-white disabled:opacity-60">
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
