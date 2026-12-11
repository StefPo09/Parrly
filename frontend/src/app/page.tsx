"use client";

import { useState } from "react";

const people = [
  { name: "Alex", initial: "A", color: "#efb4a2" },
  { name: "Jamie", initial: "J", color: "#a7c9d6" },
  { name: "Sam", initial: "S", color: "#c9c1a5" },
];

export default function Home() {
  const [amount, setAmount] = useState("84.60");
  const [copied, setCopied] = useState(false);

  const cents = Math.round(Number(amount || 0) * 100);
  const split = cents >= 0
    ? [Math.floor(cents / 3) + (cents % 3 > 0 ? 1 : 0), Math.floor(cents / 3) + (cents % 3 > 1 ? 1 : 0), Math.floor(cents / 3)]
    : [0, 0, 0];
  const format = (value: number) => `$${(value / 100).toFixed(2)}`;

  async function copyLink() {
    await navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <main className="min-h-screen bg-[#f7f8f5] px-5 pb-10 text-[#171813] sm:px-8">
      <nav className="mx-auto flex max-w-[1180px] items-center justify-between py-6">
        <a className="flex items-center gap-2 text-xl font-black tracking-[-0.04em]" href="#">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-[#235c52] text-sm text-white">P</span>
          parrly
        </a>
        <div className="hidden items-center gap-8 text-sm font-semibold text-[#66695f] md:flex">
          <a href="#how">How it works</a>
          <a href="#features">Features</a>
        </div>
        <button onClick={copyLink} className="rounded-full border border-[#dfe1da] bg-white px-4 py-2 text-sm font-bold shadow-sm">
          {copied ? "Link copied" : "Share group"}
        </button>
      </nav>

      <section className="mx-auto grid max-w-[1180px] gap-10 pt-10 lg:grid-cols-[1.08fr_.92fr] lg:items-center lg:pt-16">
        <div className="max-w-[620px]">
          <div className="mb-5 inline-flex rounded-full border border-[#dfe4da] bg-[#edf2e9] px-3 py-1 text-xs font-bold uppercase tracking-[0.14em] text-[#3d665d]">
            Easy going, even in a group
          </div>
          <h1 className="text-[clamp(3.5rem,7vw,6.8rem)] font-black leading-[0.86] tracking-[-0.065em]">
            Split the bill.<br />
            <span className="text-[#e66e50]">Not the mood.</span>
          </h1>
          <p className="mt-7 max-w-[520px] text-lg leading-8 text-[#686b61]">
            Track shared expenses, settle balances, and get back to the good stuff. Made for trips, roommates, and your favourite people.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <button className="rounded-full bg-[#235c52] px-6 py-3.5 text-sm font-bold text-white shadow-[0_8px_24px_rgba(35,92,82,.18)]">
              Create a group
            </button>
            <a href="#how" className="rounded-full border border-[#daddd3] bg-white px-6 py-3.5 text-sm font-bold">
              See how it works
            </a>
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-[520px]">
          <div className="absolute -left-5 top-16 h-28 w-28 rounded-full bg-[#e8eddd] blur-[1px]" />
          <div className="relative rotate-[1deg] rounded-[28px] border border-[#dfe1da] bg-white p-5 shadow-[0_22px_70px_rgba(47,55,43,.12)] sm:p-7">
            <div className="mb-6 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#92958a]">Group</p>
                <h2 className="mt-1 text-xl font-black">Lisbon long weekend</h2>
              </div>
              <div className="flex -space-x-2">
                {people.map((person) => (
                  <span key={person.name} className="grid h-9 w-9 place-items-center rounded-full border-2 border-white text-xs font-bold" style={{ background: person.color }}>
                    {person.initial}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-[#f3f4ef] p-5">
              <div className="mb-4 flex items-center justify-between text-sm">
                <span className="font-bold">Add an expense</span>
                <span className="rounded-full bg-white px-2.5 py-1 text-xs text-[#74776e]">Dinner</span>
              </div>
              <label className="text-xs font-bold text-[#888b80]" htmlFor="amount">Amount</label>
              <div className="mt-1 flex items-center rounded-xl border border-[#dedfd7] bg-white px-4">
                <span className="text-lg font-bold">$</span>
                <input id="amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className="min-w-0 flex-1 bg-transparent px-2 py-3 text-2xl font-black outline-none" />
                <span className="text-sm font-bold text-[#92958a]">USD</span>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              {people.map((person, index) => (
                <div key={person.name} className="flex items-center justify-between rounded-xl border border-[#eceee7] px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className="grid h-8 w-8 place-items-center rounded-full text-xs font-bold" style={{ background: person.color }}>{person.initial}</span>
                    <span className="text-sm font-bold">{person.name}</span>
                  </div>
                  <span className="text-sm font-black">{format(split[index])}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="mx-auto mt-24 grid max-w-[1180px] gap-4 md:grid-cols-3">
        {[
          ["01", "Any way you split", "Equal shares, exact amounts, weights, or percentages. Every cent lands where it should."],
          ["02", "Everyone stays clear", "One live balance view shows who paid, who owes, and who has already settled up."],
          ["03", "Less back-and-forth", "Parrly combines debts into the fewest transfers needed to make everyone even."],
        ].map(([number, title, copy]) => (
          <article key={title} className="rounded-[22px] border border-[#e1e3dc] bg-white p-6">
            <span className="text-xs font-black text-[#e66e50]">{number}</span>
            <h2 className="mt-8 text-xl font-black">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-[#74776d]">{copy}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
