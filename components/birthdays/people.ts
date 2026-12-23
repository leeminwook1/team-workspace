"use client";
import { useCallback, useEffect, useState } from "react";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { Birth } from "@/lib/birthday";

export type Person = {
  id: string; name: string; role: string; teamId: string; me: boolean; birth: Birth | null; on: string | null; left: number | null; quiet: boolean;
  mbti: string; personality: string; likes: string; dislikes: string; memo: string; done: string[]; note: string;
};
export type Dept = { id: string; name: string; color: string };
export const ROLE: Record<string, string> = { manager: "부장", secretary: "서무", deputy: "총교관", leader: "과장", vice_leader: "부과장", member: "과원" };

export function usePeople() {
  const [data, setData] = useState<{ today: string; depts: Dept[]; people: Person[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try { const r = await fetch("/api/birthdays"); if (!r.ok) throw 0; setData(await r.json()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["user"]);
  return { data, setData, failed, load };
}
