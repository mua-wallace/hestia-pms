"use client";
import { useId, useState } from "react";

/** A password input with show/hide and a Caps Lock warning. */
export function PasswordField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  aside?: React.ReactNode;
  describedBy?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const capsCheck = (e: React.KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.("CapsLock") ?? false);
  return (
    <div className="au-field">
      <div className="au-label-row">
        <label htmlFor={id}>{props.label}</label>
        {props.aside}
      </div>
      <div className="au-input-wrap">
        <input
          id={id}
          className="au-input"
          type={shown ? "text" : "password"}
          required
          autoComplete={props.autoComplete}
          autoFocus={props.autoFocus}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          onKeyUp={capsCheck}
          onKeyDown={capsCheck}
          onBlur={() => setCaps(false)}
          aria-describedby={[props.describedBy, caps ? `${id}-caps` : null].filter(Boolean).join(" ") || undefined}
        />
        <button type="button" className="au-eye" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown}>
          {shown ? (
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c5 0 8.5 4.5 9.5 7-.4 1-1.2 2.4-2.4 3.7M6.6 6.6C4.6 8 3.2 10 2.5 12c1 2.5 4.5 7 9.5 7 1.8 0 3.4-.6 4.8-1.4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path d="M2.5 12C3.5 9.5 7 5 12 5s8.5 4.5 9.5 7c-1 2.5-4.5 7-9.5 7s-8.5-4.5-9.5-7z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
              <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
            </svg>
          )}
        </button>
      </div>
      {caps && (
        <p id={`${id}-caps`} className="au-hint warn">
          Caps Lock is on.
        </p>
      )}
    </div>
  );
}

/** What a new password must have, shown as it is typed. */
export function passwordChecks(p: string) {
  return [
    { ok: p.length >= 8, text: "At least 8 characters" },
    { ok: /[a-zA-Z]/.test(p) && /[^a-zA-Z]/.test(p), text: "Letters and a number or symbol" },
  ];
}

export function PasswordChecklist({ value, id }: { value: string; id: string }) {
  return (
    <ul className="au-checks" id={id}>
      {passwordChecks(value).map((c) => (
        <li key={c.text} className={c.ok ? "met" : undefined}>
          <span aria-hidden>{c.ok ? "✓" : "•"}</span> {c.text}
          <span className="sr-only">{c.ok ? " (done)" : " (not yet)"}</span>
        </li>
      ))}
    </ul>
  );
}
