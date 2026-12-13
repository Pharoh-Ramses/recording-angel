import { notFound } from "next/navigation";
import { sessionCode } from "@angel/protocol";
import { Library } from "@/components/library";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!sessionCode.safeParse(code).success) notFound();
  return <Library key={code} code={code} />;
}
