"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { api } from "./live";
import { manages, ROLE_LABEL, useStaff } from "./StaffContext";

/** The staff pages' bar: pages, the hotel being worked on (with a switcher), who is signed in. */
export function TopBar({ right }: { current?: string; right?: React.ReactNode }) {
  const staff = useStaff();
  const path = usePathname();
  const [switching, setSwitching] = useState(false);
  const { current } = staff;
  const links: [string, string][] = [
    ["/front-desk", "Front desk"],
    ["/rates", "Rates"],
    ["/webhooks", "Webhooks"],
    ...(manages(current.role)
      ? ([
          ["/connection", "Connection & rooms"],
          ["/channels", "Channels"],
          ["/team", "Team"],
        ] as [string, string][])
      : []),
  ];

  const pick = async (id: string) => {
    if (id === "__new") return void (window.location.href = "/new-hotel");
    setSwitching(true);
    try {
      await api("/api/property", { method: "PUT", json: { id } });
      window.location.href = manages(staff.memberships.find((m) => m.propertyId === id)?.role ?? "front_desk") ? path : "/front-desk";
    } catch (e) {
      alert((e as Error).message);
      setSwitching(false);
    }
  };

  return (
    <header className="topbar">
      <div className="logo">
        Hestia PMS <span>TEST</span>
      </div>
      <select className="hotel-pick" value={current.propertyId} disabled={switching} onChange={(e) => pick(e.target.value)} aria-label="Hotel">
        {staff.memberships.map((m) => (
          <option key={m.propertyId} value={m.propertyId}>
            {m.name}
          </option>
        ))}
        <option value="__new">+ New hotel…</option>
      </select>
      <nav>
        {links.map(([href, label]) => (
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
            {label}
          </Link>
        ))}
        <a href={`/book/${current.slug}`} target="_blank" rel="noreferrer">
          Booking page ↗
        </a>
      </nav>
      <div className="right">
        {right}
        <span title={staff.user.email}>
          {staff.user.name || staff.user.email} · {ROLE_LABEL[current.role]}
        </span>
        <form action="/auth/sign-out" method="post">
          <button className="btn sm" style={{ background: "transparent", color: "#cfdbeb", borderColor: "rgba(255,255,255,.25)" }}>
            Sign out
          </button>
        </form>
      </div>
    </header>
  );
}
