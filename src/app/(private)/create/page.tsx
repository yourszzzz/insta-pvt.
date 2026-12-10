import CreateMemory from "@/components/create-memory";

export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  const { kind } = await searchParams;
  return <CreateMemory initialKind={kind === "story" ? "story" : "post"} />;
}
