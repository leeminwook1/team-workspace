import SnsEditor from "@/components/sns/SnsEditor";

export const dynamic = "force-dynamic";

export default function SnsPostPage({ params, searchParams }: { params: { id: string }; searchParams: { from?: string } }) {
  return <SnsEditor key={params.id} id={params.id} from={searchParams.from ?? ""} />;
}
