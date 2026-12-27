export interface DuplicateClientMatch {
  kind: "client_profile" | "care_client";
  id: string | number;
  name: string;
  preferredName: string | null;
  reference: string | null;
  dateOfBirth: string | null;
  status: string | null;
  href: string;
  reason: string;
}

export async function checkDuplicateClient(input: {
  name: string;
  preferredName?: string | null;
  dateOfBirth?: string | null;
  excludeProfileId?: string | null;
  excludeCareClientId?: number | null;
}): Promise<DuplicateClientMatch[]> {
  if (!input.name.trim()) return [];
  const res = await fetch(`${import.meta.env.BASE_URL}api/manager-tools/check-duplicate-client`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { matches?: DuplicateClientMatch[] };
  return data.matches ?? [];
}
