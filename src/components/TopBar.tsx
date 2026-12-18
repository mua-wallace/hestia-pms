import Link from "next/link";

const LINKS = [
  ["/front-desk", "Front desk"],
  ["/book", "Guest booking"],
  ["/webhooks", "Webhooks"],
  ["/connection", "Connection & rooms"],
] as const;

export function TopBar({ current, right }: { current: string; right?: React.ReactNode }) {
  return (
    <header className="topbar">
      <div className="logo">
        Hestia PMS <span>TEST</span>
      </div>
      <nav>
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={current === href ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className="right">{right}</div>
    </header>
  );
}
