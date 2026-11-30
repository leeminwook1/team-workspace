"use client";

import { useState } from "react";

export type Voter = { id: string; name: string };

/** '하고 싶어요 / 가고 싶어요' 체크 + 체크한 사람 이름 */
export function VoteBar({ label, voters, mine, busy, onToggle }: { label: string; voters: Voter[]; mine: boolean; busy?: boolean; onToggle: () => void }) {
  const [all, setAll] = useState(false);
  const SHOW = 4;
  const names = all ? voters : voters.slice(0, SHOW);
  return (
    <div className="ct-vote">
      <button type="button" className={`ct-vote-btn${mine ? " on" : ""}`} aria-pressed={mine} disabled={busy} onClick={onToggle}>
        <span aria-hidden>{mine ? "✅" : "🙋"}</span> {label}
        {voters.length > 0 && <b>{voters.length}</b>}
      </button>
      {voters.length > 0 && (
        <div className="ct-voters" aria-label={`${label} 체크한 사람`}>
          {names.map((v) => (
            <span key={v.id} className="ct-voter">{v.name}</span>
          ))}
          {voters.length > SHOW && (
            <button type="button" className="ct-voters-more" onClick={() => setAll(!all)}>{all ? "접기" : `외 ${voters.length - SHOW}명`}</button>
          )}
        </div>
      )}
    </div>
  );
}
