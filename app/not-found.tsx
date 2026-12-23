import { Logo } from "./logo"

export default function NotFound() {
  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-header"><Logo size={36} />
          <h1>Nothing here</h1>
          <p>This page does not exist.</p>
        </div>
      </div>
    </main>
  )
}
