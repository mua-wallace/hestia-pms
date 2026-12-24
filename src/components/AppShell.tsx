"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { KeyMark } from "./landing/KeyMark";
import { api } from "./live";
import { manages, ROLE_LABEL, useStaff } from "./StaffContext";

/*
 * The staff pages' frame: a sidebar with the hotel, the pages grouped by
 * job, and who is signed in. On a phone the sidebar slides in from a menu.
 */

type Item = { href: string; label: string; icon: keyof typeof ICONS; external?: boolean };

export function AppShell({ children }: { children: React.ReactNode }) {
  const staff = useStaff();
  const { current } = staff;
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const boss = manages(current.role);

  useEffect(() => setOpen(false), [path]);

  const groups: { title: string; items: Item[] }[] = [
    { title: "Operations", items: [{ href: "/front-desk", label: "Front desk", icon: "desk" }, { href: "/rates", label: "Rates", icon: "rates" }] },
    ...(boss ? [{ title: "Property", items: [{ href: "/rooms", label: "Rooms", icon: "rooms" } as Item] }] : []),
    {
      title: "Distribution",
      items: [
        ...(boss ? [{ href: "/channels", label: "Channels", icon: "channels" } as Item] : []),
        { href: `/book/${current.slug}`, label: "Booking page", icon: "globe", external: true },
      ],
    },
    {
      title: "Integrations",
      items: [...(boss ? [{ href: "/hestia", label: "Hestia", icon: "plug" } as Item] : []), { href: "/webhooks", label: "Webhooks", icon: "zap" }],
    },
    ...(boss
      ? [
          {
            title: "Admin",
            items: [
              { href: "/team", label: "Team", icon: "team" } as Item,
              { href: "/settings", label: "Settings", icon: "settings" } as Item,
            ],
          },
        ]
      : []),
  ];

  const pick = async (id: string) => {
    if (id === "__new") return void (window.location.href = "/new-hotel");
    setSwitching(true);
    try {
      await api("/api/property", { method: "PUT", json: { id } });
      const role = staff.memberships.find((m) => m.propertyId === id)?.role ?? "front_desk";
      window.location.href = manages(role) ? path : "/front-desk";
    } catch (e) {
      alert((e as Error).message);
      setSwitching(false);
    }
  };

  const name = staff.user.name || staff.user.email;
  const initials = (s: string) =>
    s
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("");

  return (
    <div className={`app${open ? " menu-open" : ""}`}>
      <header className="app-mobilebar">
        <button type="button" className="app-menu-btn" onClick={() => setOpen(true)} aria-label="Open the menu" aria-expanded={open}>
          <Icon name="menu" />
        </button>
        <span className="app-brand">
          <KeyMark /> Hestia <em>PMS</em>
        </span>
      </header>
      <div className="app-scrim" onClick={() => setOpen(false)} aria-hidden />

      <aside className="sb" aria-label="Main">
        <Link href="/front-desk" className="app-brand sb-brand">
          <KeyMark /> Hestia <em>PMS</em>
        </Link>

        <label className="sb-hotel">
          <span className="sb-hotel-mark" aria-hidden>
            {initials(current.name) || "H"}
          </span>
          <span className="sb-hotel-text">
            <b>{current.name}</b>
            <small>{ROLE_LABEL[current.role]}</small>
          </span>
          <Icon name="updown" />
          <select value={current.propertyId} disabled={switching} onChange={(e) => pick(e.target.value)} aria-label="Hotel">
            {staff.memberships.map((m) => (
              <option key={m.propertyId} value={m.propertyId}>
                {m.name} ({ROLE_LABEL[m.role]})
              </option>
            ))}
            <option value="__new">+ New hotel…</option>
          </select>
        </label>

        <nav className="sb-nav">
          {groups
            .filter((g) => g.items.length)
            .map((g) => (
              <div key={g.title} className="sb-group">
                <span className="sb-group-title">{g.title}</span>
                {g.items.map((it) =>
                  it.external ? (
                    <a key={it.href} href={it.href} target="_blank" rel="noreferrer" className="sb-link">
                      <Icon name={it.icon} />
                      <span>{it.label}</span>
                      <Icon name="external" small />
                    </a>
                  ) : (
                    <Link key={it.href} href={it.href} className="sb-link" aria-current={path === it.href || path.startsWith(`${it.href}/`) ? "page" : undefined}>
                      <Icon name={it.icon} />
                      <span>{it.label}</span>
                    </Link>
                  ),
                )}
              </div>
            ))}
        </nav>

        <div className="sb-user">
          <span className="sb-avatar" aria-hidden>
            {initials(name)}
          </span>
          <span className="sb-user-text" title={staff.user.email}>
            <b>{name}</b>
            <small>{staff.user.email}</small>
          </span>
          <form action="/auth/sign-out" method="post">
            <button className="sb-signout" aria-label="Sign out" title="Sign out">
              <Icon name="logout" />
            </button>
          </form>
        </div>
      </aside>

      <div className="app-main">{children}</div>
    </div>
  );
}

const ICONS = {
  desk: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  rates: <><path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z" /><circle cx="7.5" cy="7.5" r="1.2" /></>,
  rooms: <path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9" />,
  channels: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></>,
  globe: <><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>,
  plug: <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z" />,
  zap: <path d="M13 2 3 14h9l-1 8 10-12h-9z" />,
  team: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
  settings: <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />,
  logout: <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  external: <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />,
  updown: <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />,
};

export function Icon({ name, small = false }: { name: keyof typeof ICONS; small?: boolean }) {
  const s = small ? 13 : 18;
  return (
    <svg className={`ic${small ? " sm" : ""}`} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}
