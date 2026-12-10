"use client";

import { useSession } from "next-auth/react";

/**
 * 과 고르기 기본값 — 목록에 내 과가 있으면 내 과, 없으면 첫 과.
 * (목록이 order 순이라 그냥 [0]을 쓰면 늘 사진과가 기본이 되던 문제)
 */
export function useMyTeamId(): string | null {
  const { data } = useSession();
  return ((data?.user as any)?.teamId as string | null | undefined) ?? null;
}

export function pickMyTeam<T extends { id: string }>(list: T[], myTeamId: string | null | undefined, fallbackFirst = true): string {
  if (myTeamId && list.some((t) => t.id === myTeamId)) return myTeamId;
  return fallbackFirst ? list[0]?.id ?? "" : "";
}
