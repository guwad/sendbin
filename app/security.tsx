import { NAME } from "./brand";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { QRCodeSVG } from "qrcode.react";
import { useRef, useEffect, useState } from "react";
import { deviceName } from "./device-name";

async function request(path: string, body?: object) {
  const r = await fetch(
    "/api/auth/" + path,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
type Device = { id: string; token: string; userAgent?: string; createdAt: string };


export function Security({
  demo,
  providers,
}: {
  demo: boolean;
  providers: string[];
}) {
  const [enabled, enable] = useState(false);
  const [others, setOthers] = useState<Device[]>(),
    [current, setCurrent] = useState<Device>(),
    [busy, wait] = useState(false),
    [connections, linked] = useState<string[]>([]),
    [message, report] = useState("");
  const sessions = others?.length;
  // Signed in for over a day. Devices and new passkeys need the password again.
  const [stale, age] = useState(false);
  const [round, again] = useState(0);
  useEffect(() => {
    if (demo) return;
    let active = true;
    Promise.all([
      request("get-session"),
      request("list-accounts"),
      request("list-sessions").catch((error) => {
        if (error.message === "403") return null;
        throw error;
      }),
    ])
      .then(([self, accounts, devices]) => {
        if (!active) return;
        enable(!!self.user.twoFactorEnabled);
        setCurrent(self.session);
        linked(accounts.map((a: { providerId: string }) => a.providerId));
        age(!devices);
        if (devices) setOthers(devices.filter((d: Device) => d.id !== self.session.id));
      })
      .catch(() => {
        if (active) report("Unable to load account details.");
      });
    return () => {
      active = false;
    };
  }, [demo, round]);
  if (demo)
    return (
      <section>
        <b>Local preview</b>
        <small>
          Sign in to manage active sessions and connected accounts. This preview
          has no signed-in devices.
        </small>
      </section>
    );
  return (
    <section>
      {stale && <Confirm done={() => again(round + 1)} />}
      {current && <Password />}
      {current && <Passkeys stale={stale} />}
      {current && <Authenticator enabled={enabled} />}
      <b>Sessions</b>
      {stale && <small>Confirm your password above to see your signed-in devices.</small>}
      {sessions !== undefined && (
        <>
          <small>
            {sessions === 0
              ? "Only this session is active."
              : sessions +
                " other active session" +
                (sessions === 1 ? "" : "s")}
          </small>
          {[...(current ? [current] : []), ...(others || [])].map(device => (
            <div key={device.id} className="prefRow">
              <div>
                <b>{deviceName(device.userAgent)}</b><br />
                <small>Signed in {new Date(device.createdAt).toLocaleString()}</small>
              </div>
              {device.id === current?.id ? <small>This device</small> :
                <button type="button" disabled={busy} onClick={async () => {
                  if (!confirm("Sign out this session?")) return;
                  wait(true);
                  try {
                    await request("revoke-session", { token: device.token });
                    setOthers(old => old?.filter(d => d.id !== device.id));
                    report("");
                  } catch { report("Could not sign out this session."); }
                  finally { wait(false); }
                }}>Sign out</button>}
            </div>
          ))}
          {sessions > 1 && (
            <button
              type="button"
              onClick={async () => {
                if (busy || !confirm("Sign out all other sessions?")) return;
                wait(true);
                try {
                  await request("revoke-other-sessions", {});
                  setOthers([]);
                  report("");
                } catch {
                  report("Could not sign out other sessions.");
                } finally { wait(false); }
              }}
            >
              Sign out other sessions
            </button>
          )}
        </>
      )}
      <hr />
      <b>Connected accounts</b>
      {!providers.length && (
        <small>No social sign-in providers configured.</small>
      )}
      {current &&
        providers.map((provider) => (
          <div key={provider} className="prefRow">
            {provider === "google" ? "Google" : "Discord"}
            {connections.includes(provider) ? (
              <small>Connected</small>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const data = await request("link-social", {
                      provider,
                      callbackURL: "/",
                    });
                    if (!data.url) throw Error();
                    location.assign(data.url);
                  } catch {
                    report("Could not connect this account.");
                  }
                }}
              >
                Connect
              </button>
            )}
          </div>
        ))}
      {message && <small role="alert">{message}</small>}
    </section>
  );
}

function Confirm({ done }: { done: () => void }) {
  const [password, type] = useState("");
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  async function send() {
    if (!password || busy) return;
    wait(true);
    report("");
    try {
      const r = await fetch("/api/confirm", {
        method: "POST",
        headers: { "content-type": "application/json", "x-host-ui": "1" },
        body: JSON.stringify({ password }),
      });
      if (r.ok) return done();
      report(r.status === 403 ? "That password is not right."
        : r.status === 429 ? "Too many tries. Wait 10 minutes." : "Could not check your password.");
    } catch { report("Could not reach the server."); }
    finally { wait(false); }
  }
  return <>
    <b>Confirm it&apos;s you</b>
    <small>You signed in a while ago. Enter your password to add a passkey or manage your devices.</small>
    <div className="confirmRow">
      <input type="password" className="accountInput" aria-label="Current password" placeholder="Current password"
        autoComplete="current-password" maxLength={128} value={password} onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void send(); } }} />
      <button type="button" disabled={busy || !password} onClick={send}>Confirm</button>
    </div>
    {message && <small role="alert">{message}</small>}
    <hr />
  </>;
}

function Password() {
  const blank = { current: "", next: "", repeat: "" };
  const [open, show] = useState(false);
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  const [form, fill] = useState(blank);
  async function save() {
    if (form.next.length < 8) return report("Use at least 8 characters.");
    if (form.next !== form.repeat) return report("The new passwords do not match.");
    wait(true);
    report("");
    try {
      await request("change-password", {
        currentPassword: form.current, newPassword: form.next, revokeOtherSessions: true,
      });
      fill(blank);
      show(false);
      report("Password changed. Other devices were signed out.");
    } catch { report("Could not change it. Check your current password."); }
    finally { wait(false); }
  }
  return <>
    <b>Password</b>
    {!open ? <button type="button" onClick={() => { show(true); report(""); }}>Change password</button> :
      <div className="config" style={{display:"grid", gap:12, minWidth:0}}>
        {([["current", "Current password", "current-password"], ["next", "New password", "new-password"],
          ["repeat", "Repeat new password", "new-password"]] as const).map(([key, label, complete]) => (
          <label key={key}>{label}
            <input type="password" className="accountInput" autoComplete={complete} maxLength={128} value={form[key]}
              onChange={e => fill({ ...form, [key]: e.target.value })}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
          </label>
        ))}
        <div className="prefRow">
          <button type="button" disabled={busy} onClick={() => { show(false); report(""); fill(blank); }}>Cancel</button>
          <button type="button" disabled={busy} onClick={save}>Save password</button>
        </div>
      </div>}
    {message && <small role="status">{message}</small>}
    <hr />
  </>;
}

type SavedPasskey = { id: string; name?: string; createdAt: string };
function Passkeys({ stale }: { stale: boolean }) {
  const [list, keep] = useState<SavedPasskey[]>();
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  useEffect(() => {
    request("passkey/list-user-passkeys").then(keep, () => report("Could not load your passkeys."));
  }, []);
  async function add() {
    wait(true);
    report("");
    try {
      const options = await fetch("/api/auth/passkey/generate-register-options", { cache: "no-store" });
      if (options.status === 403) return report("Reopen this page and confirm your password first.");
      if (!options.ok) throw Error();
      const { clientExtensionResults: _, ...response } =
        await startRegistration({ optionsJSON: await options.json() });
      await request("passkey/verify-registration", { response, name: deviceName(navigator.userAgent) });
      keep(await request("passkey/list-user-passkeys"));
    } catch (error) {
      const name = (error as Error).name;
      report(name === "InvalidStateError" ? "This device already has a passkey for your account."
        : name === "NotAllowedError" ? "" : "Could not add a passkey on this device.");
    } finally { wait(false); }
  }
  return <>
    <b>Passkeys</b>
    <small>Sign in with your fingerprint, face or device PIN instead of a password.</small>
    {list?.map((item) => (
      <div key={item.id} className="prefRow">
        <div>
          <b>{item.name || "Passkey"}</b><br />
          <small>Added {new Date(item.createdAt).toLocaleDateString()}</small>
        </div>
        <button type="button" disabled={busy} onClick={async () => {
          if (!confirm("Remove this passkey? You can no longer sign in with it.")) return;
          wait(true);
          try {
            await request("passkey/delete-passkey", { id: item.id });
            keep((old) => old?.filter((row) => row.id !== item.id));
            report("");
          } catch { report("Could not remove this passkey."); }
          finally { wait(false); }
        }}>Remove</button>
      </div>
    ))}
    {list && (browserSupportsWebAuthn()
      ? stale ? <small>Confirm your password above to add one.</small>
        : <button type="button" disabled={busy} onClick={add}>Add a passkey</button>
      : <small>This browser does not support passkeys.</small>)}
    {message && <small role="alert">{message}</small>}
    <hr />
  </>;
}

function Authenticator({ enabled }: { enabled: boolean }) {
  const [open, show] = useState(false);
  const [setup, save] = useState<{totpURI: string; backupCodes: string[]}>();
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const [saved, confirmSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function submit() {
    const value = input.current?.value || "";
    if (!value || busy) return;
    wait(true);
    report("");
    try {
      if (setup) await request("two-factor/verify-totp", {code: value.trim()});
      else if (enabled) await request("two-factor/disable", {password: value});
      else {
        save(await request("two-factor/enable", {password: value}));
        return;
      }
      location.reload();
    } catch { report("Could not verify. Check your password or code and try again."); }
    finally { wait(false); }
  }
  return <>
    <b>Two-factor authentication</b>
    <small>{enabled ? "Enabled for password sign-in." : "Require an authenticator code after your password."}</small>
    {!open ? <button type="button" onClick={() => show(true)}>{enabled ? "Disable two-factor authentication" : "Set up authenticator"}</button> :
      <div className="config" style={{display:"grid", gap:12, minWidth:0}}>
        {setup && <>
          <small>Scan this code in your authenticator app.</small>
          <QRCodeSVG value={setup.totpURI} size={184} marginSize={4} />
          <b>Recovery codes</b>
          <small>Save these privately before continuing. Each replaces one authenticator code.</small>
          <code style={{whiteSpace:"pre-wrap"}}>{setup.backupCodes.join("\n")}</code>
          <label><input type="checkbox" checked={saved} onChange={e=>confirmSaved(e.target.checked)} /> I saved my recovery codes</label>
        </>}
        <label>{setup ? "Authenticator code" : "Current password"}
          <input key={String(!!setup)} ref={input} type={setup ? "text" : "password"}
            autoComplete={setup ? "one-time-code" : "current-password"}
            onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault(); if(!setup||saved) void submit()}}}
            style={{display:"block",width:"100%",background:"#111216",color:"inherit",padding:10,border:"1px solid #35363b",borderRadius:6}} />
        </label>
        {error && <small role="alert">{error}</small>}
        <div className="prefRow">
          <button type="button" disabled={busy} onClick={()=>{save(undefined);show(false);confirmSaved(false);report("")}}>Cancel</button>
          <button type="button" disabled={busy || (!!setup && !saved)} onClick={submit}>{setup ? "Verify and enable" : enabled ? "Confirm disable" : "Continue"}</button>
        </div>
      </div>}
    <hr />
  </>;
}

