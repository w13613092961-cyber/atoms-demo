import { ShowcaseClient } from "@/components/ShowcaseClient";

export default async function ShowcasePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const { templateId } = await params;
  return <ShowcaseClient templateId={templateId} />;
}
