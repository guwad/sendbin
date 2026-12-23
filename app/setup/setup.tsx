"use client"
import { Logo } from "../logo"
import { NAME, SLUG } from "../brand"
import { ArrowRight, EnvelopeSimple, Key, LockKey, User, WarningCircle } from "@phosphor-icons/react"
import { useState } from "react"
import { Restore } from "./restore"

const fields = [
  { name: "code", label: "Setup code", icon: Key, type: "text", complete: "off", max: 40, hint: "XXXXX-XXXXX" },
  { name: "name", label: "Name", icon: User, type: "text", complete: "name", max: 60 },
  { name: "email", label: "Email", icon: EnvelopeSimple, type: "email", complete: "username", max: 254 },
  { name: "password", label: "Password", icon: LockKey, type: "password", complete: "new-password", max: 128, hint: "At least 8 characters" },
  { name: "repeat", label: "Repeat password", icon: LockKey, type: "password", complete: "new-password", max: 128 },
]

export default function Setup() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [restoring, restore] = useState(false)
  if (restoring) return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>Restore a backup</h1>
          <p>Brings back every account, file and setting. Your setup code is in the server log. Run <code>docker compose logs {SLUG}</code> to see it.</p>
        </div>
        <Restore back={() => restore(false)} />
      </div>
    </main>
  )
  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>Set up {NAME}</h1>
          <p>Create the owner account. Your setup code is in the server log. Run <code>docker compose logs {SLUG}</code> to see it.</p>
        </div>
        <form className="auth-form" onSubmit={async (e) => {
          e.preventDefault()
          const { repeat, ...form } = Object.fromEntries(new FormData(e.currentTarget))
          if (form.password !== repeat) return setError("The passwords do not match.")
          setBusy(true)
          setError("")
          try {
            const r = await fetch("/api/setup", {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-host-ui": "1" },
              body: JSON.stringify(form),
            })
            if (r.ok) return location.assign("/dashboard")
            if (r.status === 410) return location.assign("/login")
            setError(r.status === 403
              ? `That setup code is not right. Use the newest one in the log, and open ${NAME} at its configured address.`
              : "Check your details and try again.")
          } catch {
            setError("Could not reach the server.")
          }
          setBusy(false)
        }}>
          {fields.map(({ name, label, icon: Icon, type, complete, max, hint }) => (
            <div className="auth-field" key={name}>
              <label htmlFor={"setup-" + name} className="auth-field-label">{label}</label>
              <div className="auth-input-wrap">
                <Icon className="auth-input-icon" />
                <input id={"setup-" + name} name={name} type={type} autoComplete={complete} maxLength={max}
                  minLength={type === "password" ? 8 : undefined} placeholder={hint} required disabled={busy} />
              </div>
            </div>
          ))}
          {error && <div role="alert" className="auth-error"><WarningCircle size={15} weight="fill" /><span>{error}</span></div>}
          <button className="auth-submit" disabled={busy}>
            Create owner account
            {!busy && <ArrowRight size={15} weight="bold" />}
          </button>
          <button type="button" className="auth-link" disabled={busy} onClick={() => restore(true)}>Restore a backup instead</button>
        </form>
      </div>
    </main>
  )
}
