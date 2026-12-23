"use client"
import { Logo } from "../logo"
import {
  ArrowRight,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  Fingerprint,
  LockKey,
  WarningCircle,
} from "@phosphor-icons/react"
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser"
import { useEffect, useState } from "react"
import { brand, NAME } from "../brand"

function DiscordIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="#5865F2" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  )
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.615 24 12.255 24z" />
      <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z" />
      <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.64 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  )
}

export default function Login({
  enabled,
  providers,
  signup,
}: {
  signup: boolean
  enabled: boolean
  providers: string[]
}) {
  const [challenge, setChallenge] = useState("")
  const [busy, setBusy] = useState(false)
  const [showPass, setShowPass] = useState(false)
  const [error, setError] = useState("")
  const [passkeys, setPasskeys] = useState(false)
  useEffect(() => setPasskeys(browserSupportsWebAuthn()), [])

  async function usePasskey() {
    setBusy(true)
    setError("")
    try {
      const options = await fetch("/api/auth/passkey/generate-authenticate-options", { cache: "no-store" })
      if (!options.ok) throw Error()
      const { clientExtensionResults: _, ...response } =
        await startAuthentication({ optionsJSON: await options.json() })
      const res = await fetch("/api/auth/passkey/verify-authentication", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response }),
      })
      if (res.ok) return location.assign("/")
      setError(res.status === 403
        ? "This account is disabled. Ask an administrator for help."
        : "That passkey did not work. It may have been removed from your account.")
    } catch (e) {
      // Closing the browser's own window is not a failure.
      if ((e as Error).name !== "NotAllowedError") setError("Could not use a passkey on this device.")
    }
    setBusy(false)
  }

  async function submit(provider?: string, form?: FormData) {
    setBusy(true)
    setError("")
    try {
      const res = await fetch(
        "/api/auth/sign-in/" + (provider ? "social" : "email"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            provider
              ? { provider, callbackURL: "/", errorCallbackURL: "/login?failed=1" }
              : Object.fromEntries(form!),
          ),
        },
      )
      if (res.status === 403) {
        const pending = (await res.json().catch(() => null))?.message === "Account pending"
        setError(pending ? "An administrator still has to approve this account."
          : "This account is disabled. Ask an administrator for help.")
        setBusy(false)
        return
      }
      if (res.status === 429) {
        setError("Too many tries. Wait a few seconds.")
        setBusy(false)
        return
      }
      if (!res.ok) throw Error()
      const data = await res.json()
      if (data.twoFactorRedirect) { setChallenge("totp"); setBusy(false); return }
      location.assign(data.url || "/")
    } catch {
      setError(provider ? "Could not sign in with that account." : "That email or password is not right.")
      setBusy(false)
    }
  }

  if (challenge) return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} /><h1>Verify sign-in</h1>
          <p>{challenge === "totp" ? "Enter the six-digit code from your authenticator." : "Enter one unused recovery code."}</p>
        </div>
        <form className="auth-form" key={challenge} onSubmit={async e => {
          e.preventDefault()
          const code = String(new FormData(e.currentTarget).get("code")).trim()
          setBusy(true)
          try {
            const r = await fetch("/api/auth/two-factor/verify-" + challenge, {
              method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({code})
            })
            if (!r.ok) throw Error()
            location.assign("/dashboard")
          } catch { setError("Could not verify. Check the code or sign in again."); setBusy(false) }
        }}>
          <div className="auth-input-wrap">
            <LockKey className="auth-input-icon" />
            <input name="code" required autoFocus aria-label="Verification code" autoComplete="one-time-code"
              inputMode={challenge === "totp" ? "numeric" : "text"} />
          </div>
          {error && <small role="alert">{error}</small>}
          <button className="auth-submit" disabled={busy}>Verify</button>
          <button type="button" disabled={busy} onClick={() => {
            setError(""); setChallenge(challenge === "totp" ? "backup-code" : "totp")
          }}>{challenge === "totp" ? "Use a recovery code" : "Use authenticator"}</button>
          <a href="/login">Back to sign in</a>
        </form>
      </div>
    </main>
  )

  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>{brand().name === NAME ? "Sign in" : "Sign in to " + brand().name}</h1>
          <p>{brand().message || "Access your private file library."}</p>
        </div>

        <form
          className="auth-form"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(undefined, new FormData(e.currentTarget))
          }}
        >
          <div className="auth-field">
            <label htmlFor="auth-email" className="auth-field-label">Email</label>
            <div className="auth-input-wrap">
              <EnvelopeSimple className="auth-input-icon" />
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="username"
                placeholder="you@example.com"
                required
                disabled={!enabled || busy}
              />
            </div>
          </div>

          <div className="auth-field">
            <label htmlFor="auth-password" className="auth-field-label">Password</label>
            <div className="auth-input-wrap">
              <LockKey className="auth-input-icon" />
              <input
                id="auth-password"
                name="password"
                type={showPass ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Enter your password"
                required
                disabled={!enabled || busy}
              />
              <button
                type="button"
                className="auth-eye"
                tabIndex={-1}
                aria-label={showPass ? "Hide password" : "Show password"}
                onClick={() => setShowPass((v) => !v)}
              >
                {showPass ? <EyeSlash /> : <Eye />}
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="auth-error">
              <WarningCircle size={15} weight="fill" />
              <span>{error}</span>
            </div>
          )}

          <button className="auth-submit" disabled={!enabled || busy}>
            {busy ? "Signing in…" : "Continue"}
            {!busy && <ArrowRight size={15} weight="bold" />}
          </button>
        </form>

        {enabled && (passkeys || providers.length > 0) && <div className="auth-divider">or continue with</div>}

        <div className="auth-oauth">
          {enabled && passkeys && (
            <button type="button" disabled={busy} onClick={() => void usePasskey()}>
              <Fingerprint size={16} />
              Passkey
            </button>
          )}
          {(["discord", "google"] as const).filter((key) => providers.includes(key)).map((key) => {
            const label = key === "google" ? "Google" : "Discord"
            return (
              <button
                type="button"
                key={key}
                disabled={!enabled || busy}
                onClick={() => void submit(key)}
              >
                {key === "google" ? <GoogleIcon /> : <DiscordIcon />}
                {label}
              </button>
            )
          })}
        </div>

        {signup && <p className="auth-foot">New here? <a href="/register">Create an account</a></p>}
        {!enabled && (
          <p className="auth-foot">Owner sign-in isn&apos;t configured in this environment.</p>
        )}
      </div>
    </main>
  )
}
