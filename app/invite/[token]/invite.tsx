"use client"
import { Logo } from "../../logo"
import { brand } from "../../brand"
import { ArrowRight, EnvelopeSimple, LockKey, User, WarningCircle } from "@phosphor-icons/react"
import { useState } from "react"

export default function Invite({ token, link, signedInAs, open }: {
  token: string
  link: { reset: boolean; email: string | null } | null
  signedInAs?: string
  /** Set when anybody can make an account. "ask" means an administrator approves it first. */
  open?: "ask" | "open"
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const [sent, setSent] = useState(false)
  if (sent) return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>Almost there</h1>
          <p>An administrator has to approve your account. After that you can sign in with your email and password.</p>
        </div>
        <a className="auth-submit" href="/login">Go to sign in</a>
      </div>
    </main>
  )
  if (!link || signedInAs) return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>{link ? "You are already signed in" : "This link does not work"}</h1>
          <p>{link
            ? "You are signed in as " + signedInAs + ". Open this invite in a private window or sign out first."
            : "It may have expired or already been used. Ask an administrator for a new one."}</p>
        </div>
        <a className="auth-submit" href={link ? "/dashboard" : "/login"}>{link ? "Back to your files" : "Go to sign in"}</a>
      </div>
    </main>
  )

  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>{link.reset ? "Choose a new password" : "Create your account"}</h1>
          <p>{link.reset ? "For " + link.email + ". Other devices will be signed out." : open === "ask" ? "An administrator approves new accounts." : open ? `Join ${brand().name}.` : `You have been invited to ${brand().name}.`}</p>
        </div>
        <form className="auth-form" onSubmit={async (e) => {
          e.preventDefault()
          const form = Object.fromEntries(new FormData(e.currentTarget))
          if (form.password !== form.repeat) return setError("The passwords do not match.")
          setBusy(true)
          setError("")
          try {
            const r = await fetch(open ? "/api/register" : "/api/invite", {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-host-ui": "1" },
              body: JSON.stringify({ token, name: form.name, email: form.email, password: form.password }),
            })
            if (r.status === 202) return setSent(true)
            if (r.ok) return location.assign(link.reset ? "/login" : "/dashboard")
            setError(r.status === 410 ? "This link has expired or was already used."
              : r.status === 429 ? "Too many new accounts right now. Try again later."
              : r.status === 409 ? "An account with that email already exists."
              : "Check your details and try again.")
          } catch {
            setError("Could not reach the server.")
          }
          setBusy(false)
        }}>
          {!link.reset && <>
            <div className="auth-field">
              <label htmlFor="invite-name" className="auth-field-label">Name</label>
              <div className="auth-input-wrap">
                <User className="auth-input-icon" />
                <input id="invite-name" name="name" autoComplete="name" maxLength={60} required disabled={busy} />
              </div>
            </div>
            <div className="auth-field">
              <label htmlFor="invite-email" className="auth-field-label">Email</label>
              <div className="auth-input-wrap">
                <EnvelopeSimple className="auth-input-icon" />
                <input id="invite-email" name="email" type="email" autoComplete="username" maxLength={254} required disabled={busy} />
              </div>
            </div>
          </>}
          {[["password", "Password"], ["repeat", "Repeat password"]].map(([name, label]) => (
            <div className="auth-field" key={name}>
              <label htmlFor={"invite-" + name} className="auth-field-label">{label}</label>
              <div className="auth-input-wrap">
                <LockKey className="auth-input-icon" />
                <input id={"invite-" + name} name={name} type="password" autoComplete="new-password"
                  minLength={8} maxLength={128} placeholder={name === "password" ? "At least 8 characters" : undefined}
                  required disabled={busy} />
              </div>
            </div>
          ))}
          {error && <div role="alert" className="auth-error"><WarningCircle size={15} weight="fill" /><span>{error}</span></div>}
          <button className="auth-submit" disabled={busy}>
            {link.reset ? "Save password" : "Create account"}
            {!busy && <ArrowRight size={15} weight="bold" />}
          </button>
          {open && <a className="auth-link" href="/login">Already have an account? Sign in</a>}
        </form>
      </div>
    </main>
  )
}
