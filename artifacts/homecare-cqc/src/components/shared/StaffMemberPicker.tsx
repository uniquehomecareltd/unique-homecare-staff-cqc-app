import { useMemo, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";

interface StaffAccount {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  staffCode: string | null;
  archivedAt: string | null;
}

const UNASSIGNED_SENTINEL = "__unassigned__";
const OTHER_SENTINEL = "__other__";
const LEGACY_PREFIX = "__legacy__:";

function formatStaffName(member: StaffAccount): string {
  const full = [member.firstName, member.lastName].filter(Boolean).join(" ").trim();
  return full || member.email || member.staffCode || member.id;
}

export function useActiveStaffNames() {
  return useQuery<string[]>({
    queryKey: ["active-staff-picker"],
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}api/auth/staff`, { credentials: "include" });
      if (!res.ok) return [];
      const data = (await res.json()) as { staff?: StaffAccount[] };
      const names = (data.staff ?? [])
        .filter((s) => !s.archivedAt)
        .map(formatStaffName)
        .filter(Boolean);
      return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "en-GB"));
    },
  });
}

export interface StaffMemberPickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  allowUnassigned?: boolean;
  unassignedLabel?: string;
  allowOther?: boolean;
  otherPlaceholder?: string;
  disabled?: boolean;
  className?: string;
}

export function StaffMemberPicker({
  id,
  value,
  onChange,
  placeholder = "Select active staff member",
  allowUnassigned = false,
  unassignedLabel = "Unassigned",
  allowOther = false,
  otherPlaceholder = "Enter supervisor or assessor name",
  disabled = false,
  className,
}: StaffMemberPickerProps) {
  const { data: activeNames = [], isLoading } = useActiveStaffNames();

  const normalizedMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const name of activeNames) {
      map.set(name.trim().replace(/\s+/g, " ").toLowerCase(), name);
    }
    return map;
  }, [activeNames]);

  const trimmedValue = value.trim();
  const matchedActive = trimmedValue
    ? normalizedMap.get(trimmedValue.replace(/\s+/g, " ").toLowerCase()) ?? null
    : null;
  const isLegacyNonActive = Boolean(trimmedValue && !matchedActive);

  const [usingOther, setUsingOther] = useState<boolean>(allowOther && isLegacyNonActive);

  useEffect(() => {
    if (allowOther && isLegacyNonActive) {
      setUsingOther(true);
    } else if (matchedActive || !trimmedValue) {
      if (!allowOther) setUsingOther(false);
    }
  }, [allowOther, isLegacyNonActive, matchedActive, trimmedValue]);

  const selectValue = (() => {
    if (allowOther && usingOther) return OTHER_SENTINEL;
    if (!trimmedValue) return allowUnassigned ? UNASSIGNED_SENTINEL : "";
    if (matchedActive) return matchedActive;
    return `${LEGACY_PREFIX}${value}`;
  })();

  function handleSelectChange(next: string) {
    if (next === UNASSIGNED_SENTINEL) {
      setUsingOther(false);
      onChange("");
      return;
    }
    if (next === OTHER_SENTINEL) {
      setUsingOther(true);
      if (matchedActive) onChange("");
      return;
    }
    if (next.startsWith(LEGACY_PREFIX)) {
      setUsingOther(false);
      onChange(next.slice(LEGACY_PREFIX.length));
      return;
    }
    setUsingOther(false);
    onChange(next);
  }

  return (
    <div className={className ? `space-y-2 ${className}` : "space-y-2"}>
      <Select value={selectValue} onValueChange={handleSelectChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full bg-background">
          <SelectValue placeholder={isLoading ? "Loading active staff..." : placeholder} />
        </SelectTrigger>
        <SelectContent>
          {allowUnassigned && <SelectItem value={UNASSIGNED_SENTINEL}>{unassignedLabel}</SelectItem>}
          {!allowOther && isLegacyNonActive && (
            <SelectItem value={`${LEGACY_PREFIX}${value}`}>
              {value} (not an active staff account)
            </SelectItem>
          )}
          {activeNames.map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
          {allowOther && <SelectItem value={OTHER_SENTINEL}>Other (enter name)</SelectItem>}
        </SelectContent>
      </Select>
      {allowOther && usingOther && (
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={otherPlaceholder}
          disabled={disabled}
        />
      )}
    </div>
  );
}
