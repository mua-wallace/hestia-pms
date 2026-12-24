"use client";
import { PageHeader } from "./PageHeader";
import { useEffect, useState } from "react";
import { api } from "./live";
import { ROLE_LABEL, useStaff, type Role } from "./StaffContext";

type Member = { user_id: string; role: Role; full_name: string | null; email: string | null; created_at: string };
type Invite = { email: string; role: Role; created_at: string };
type TeamData = { members: Member[]; invites: Invite[]; result?: string | null };

/** Who works at this hotel, and invitations. Owners and managers only. */
export function Team() {
  const { user, current } = useStaff();
  const [team, setTeam] = useState<TeamData | null>(null);
  const [form, setForm] = useState({ email: "", role: "front_desk" as Role });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api<TeamData>("/api/team").then(setTeam);
  }, []);

  const act = async (json: Record<string, unknown>, done: (r: TeamData) => string) => {
    setMsg(null);
    try {
      const r = await api<TeamData>("/api/team", { method: "POST", json });
      setTeam(r);
      setMsg({ ok: true, text: done(r) });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    const email = form.email.trim();
    void act({ action: "invite", email, role: form.role }, (r) => {
      setForm({ ...form, email: "" });
      return r.result === "added"
        ? `${email} already had an account and is now on the staff.`
        : `Invitation saved. ${email} joins when they create an account (or sign in) with that email at ${window.location.origin}/sign-in.`;
    });
  };

  return (
    <>
      <main className="page" style={{ maxWidth: 980 }}>
        <PageHeader title="Team" description={`Who works at ${current.name}, and what each person can do. Invite people by email.`} />
        {msg && <div className={msg.ok ? "ok" : "error"}>{msg.text}</div>}

        <form className="card pad" style={{ display: "grid", gap: 12 }} onSubmit={invite}>
          <h2>Invite someone</h2>
          <div className="row" style={{ alignItems: "end" }}>
            <label className="field grow">
              Email
              <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </label>
            <label className="field">
              Role
              <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                <option value="front_desk">Front desk</option>
                {current.role === "owner" && <option value="manager">Manager</option>}
              </select>
            </label>
            <button className="btn primary">Invite</button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Front desk: bookings, check-in and check-out, webhooks. Managers also: connection to Hestia, rooms, settings and the team. No email is sent: give them the sign-in address.
          </p>
        </form>

        <section className="card">
          <table className="list">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {team?.members.map((m) => (
                <tr key={m.user_id}>
                  <td>
                    {m.full_name || "—"} {m.user_id === user.id && <span className="muted small">(you)</span>}
                  </td>
                  <td>{m.email}</td>
                  <td>{ROLE_LABEL[m.role]}</td>
                  <td style={{ textAlign: "right" }}>
                    {m.role !== "owner" && m.user_id !== user.id && (current.role === "owner" || m.role === "front_desk") && (
                      <button
                        className="btn sm danger"
                        onClick={() => confirm(`Remove ${m.full_name || m.email} from ${current.name}?`) && act({ action: "remove", user_id: m.user_id }, () => "Removed.")}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {team?.invites.map((i) => (
                <tr key={i.email}>
                  <td className="muted">Invited</td>
                  <td>{i.email}</td>
                  <td>{ROLE_LABEL[i.role]}</td>
                  <td style={{ textAlign: "right" }}>
                    <button className="btn sm" onClick={() => act({ action: "cancel", email: i.email }, () => "Invitation cancelled.")}>
                      Cancel invitation
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </>
  );
}
