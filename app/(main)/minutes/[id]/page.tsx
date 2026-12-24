import MinutesLive from "@/components/docs/MinutesLive";

export const dynamic = "force-dynamic";

export default function MinutesPage({ params }: { params: { id: string } }) {
  return <MinutesLive key={params.id} id={params.id} />;
}
