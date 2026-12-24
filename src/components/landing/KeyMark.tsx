/** A hotel room key's brass tag. */
export function KeyMark({ big = false }: { big?: boolean }) {
  const s = big ? 44 : 26;
  return (
    <svg className="lp-key" width={s} height={s} viewBox="0 0 32 32" aria-hidden>
      <rect x="7" y="3" width="18" height="26" rx="9" fill="currentColor" />
      <circle cx="16" cy="10" r="2.6" fill="var(--lp-navy)" />
      <path d="M12.5 17.5h7M12.5 21.5h4.5" stroke="var(--lp-navy)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
