import { Suspense } from "react";
import JoinGroupClient from "./JoinGroupClient";

type PageProps = {
  params: Promise<{ token: string }>;
};

async function InviteContent({ params }: PageProps) {
  const { token } = await params;
  return <JoinGroupClient token={token} />;
}

export default function JoinGroupPage({
  params,
}: PageProps) {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center bg-[#f7f8f5] text-sm font-semibold text-[#74776d]">Loading invite…</main>}>
      <InviteContent params={params} />
    </Suspense>
  );
}
