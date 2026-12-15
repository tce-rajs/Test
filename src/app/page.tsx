import { WorkspaceApp } from "@/components/WorkspaceApp";
import { getWorkspaceSnapshot } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; id?: string }>;
}) {
  const initialData = await getWorkspaceSnapshot();
  const { invite, id } = await searchParams;
  return (
    <WorkspaceApp
      initialData={initialData}
      initialInviteCode={invite ?? null}
      initialInviteIdentifier={id ?? null}
    />
  );
}
