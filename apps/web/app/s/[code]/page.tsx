import { Listener } from "@/components/listener";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <Listener key={code} code={code.toUpperCase()} />;
}
