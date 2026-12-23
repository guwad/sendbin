"use client";
import dynamic from "next/dynamic";
import { version } from "../package.json";
import { NAME } from "./brand";
import { Colors } from "./colors";
import { showTheme, STANDARD, type Theme } from "./theme";
import {
  DownloadSimple,
  MagnifyingGlass,
  Monitor,
  ShieldCheck,
  LinkSimple,
  LinkSimpleHorizontal as LinkBreak,
  UploadSimple,
  HardDrives,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import { AccountName } from "./security-name";
import { initial } from "./layout-menu";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { GearSix, X, User, Keyboard, SignOut } from "@phosphor-icons/react";
import { useState, useRef, useImperativeHandle } from "react";
import { defaults, render, type SharedEmbed } from "./embed";
// Loaded when somebody opens them, so the file list is there sooner.
const loading = () => <small>Loading…</small>;
const Administrator = dynamic(() => import("./administrator").then((m) => m.Administrator), { loading });
const Activity = dynamic(() => import("./activity").then((m) => m.Activity), { loading });
const Security = dynamic(() => import("./security").then((m) => m.Security), { loading });
const ShareX = dynamic(() => import("./sharex").then((m) => m.ShareX), { loading });
const ShortLinks = dynamic(() => import("./short-links").then((m) => m.ShortLinks), { loading });
const Import = dynamic(() => import("./import").then((m) => m.Import), { loading });
const sections = [
  { name: "Account", icon: User, terms: "profile avatar picture name" },
  {
    name: "Dashboard",
    icon: Monitor,
    terms: "appearance theme color accent background light dark home start paste drop upload deletion navigation mute viewer",
  },
  {
    name: "File views",
    icon: LinkSimple,
    terms: "discord embed color preview title description caption text mime alignment",
  },
  {
    name: "Security",
    icon: ShieldCheck,
    terms: "passkey fingerprint sessions oauth devices sign in password two-factor",
  },
  { name: "Activity", icon: ClockCounterClockwise, terms: "history log sign-ins events recent" },
  {
    name: "Uploaders",
    icon: UploadSimple,
    terms: "ShareX shell Flameshot uploader keys domain password expiry",
  },
  { name: "Short links", icon: LinkBreak, terms: "url shortener redirect vanity clicks" },
  { name: "Import", icon: UploadSimple, terms: "zip folder zipline xbackbone move migrate csv" },
  { name: "Export", icon: DownloadSimple, terms: "download archive backup files folders zip inventory metadata",
  },
];
export default function ProfileMenu({
  domains,
  settingsRef,
  view,
  changeView,
  profile,
  providers,
  theme,
}: {
  theme: Theme;
  domains: string[];
  view: typeof initial;
  changeView: (v: typeof initial) => void;
  settingsRef: React.Ref<() => void>;
  profile: { name: string; demo: boolean; admin: boolean; picture?: string; reports?: number; waiting?: number; source?: string };
  providers: string[];
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [picture, savePicture] = useState(profile.picture || ""),
    [draft, setDraft] = useState(picture),
    [loading, busy] = useState(false);
  async function choose(file?: File) {
    if (!file) return;
    fail("");
    if (
      file.size > 10485760 ||
      !["image/png", "image/jpeg", "image/webp"].includes(file.type)
    ) {
      fail("Choose a PNG, JPEG or WebP up to 10 MB.");
      return;
    }
    busy(true);
    try {
      const bitmap = await createImageBitmap(file);
      const side = Math.min(bitmap.width, bitmap.height);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas
        .getContext("2d")!
        .drawImage(
          bitmap,
          (bitmap.width - side) / 2,
          (bitmap.height - side) / 2,
          side,
          side,
          0,
          0,
          256,
          256,
        );
      bitmap.close();
      setDraft(canvas.toDataURL("image/webp", 0.94));
    } catch {
      fail("Could not open this image.");
    } finally {
      busy(false);
    }
  }
  const panel = useRef<HTMLDivElement>(null);
  const [tab, show] = useState("Account"),
    [prefs, setPrefs] = useState(view);
  const [filter, filterBy] = useState("");
  const matches = sections.filter((x) =>
    (x.name + " " + x.terms)
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const [colors, paint] = useState(theme);
  const [saved, keep] = useState(theme);
  const [keys, shortcuts] = useState(false);
  const [open, setOpen] = useState(false),
    // What administrators set for everybody comes along as "standard".
    [s, set] = useState<typeof defaults & { standard?: SharedEmbed & { site: string; theme: Theme } }>(defaults),
    [error, fail] = useState("");
  const example = render(s, {
    name: "IMG_4821.jpg",
    size: 172032,
    type: "image/jpeg",
  });
  useImperativeHandle(settingsRef, () => () => {
    void launch(false);
  });
  async function launch(help: boolean) {
    setDraft(picture);
    shortcuts(help);
    filterBy("");
    show("Account");
    setPrefs(view);
    fail("");
    setOpen(true);
    if (!help)
      try {
        const r = await fetch("/api/embeds");
        if (!r.ok) throw Error();
        set({ ...defaults, ...(await r.json()) });
      } catch {
        fail("Could not load settings");
      }
  }
  return (
    <>
      <Menu.Root>
        <Menu.Trigger aria-label="Profile" className="avatar">
          {picture ? <img src={picture} alt="" /> : <User weight="bold" />}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={8} style={{ zIndex: 8 }}>
            <Menu.Popup className="profile">
              <small>{profile.name}</small>

              <Menu.Item onClick={() => launch(false)}>
                <GearSix />
                Settings
              </Menu.Item>
              {profile.admin && <Menu.Item
                onClick={() => {
                  shortcuts(false);
                  show("Administrator");
                  setOpen(true);
                }}
              >
                <HardDrives />
                Administrator
                {!!profile.waiting && !profile.reports && <small className="menuCount">{profile.waiting} waiting</small>}
                {!!profile.reports && <small className="menuCount">{profile.reports} {profile.reports === 1 ? "report" : "reports"}</small>}
              </Menu.Item>}
              <Menu.Item className="onlyKeyboard" onClick={() => launch(true)}>
                <Keyboard />
                Keyboard shortcuts
              </Menu.Item>
              {!profile.demo && <hr />}
              {!profile.demo && (
                <Menu.Item
                  onClick={async () => {
                    const r = await fetch("/api/auth/sign-out", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: "{}",
                    });
                    if (r.ok) location.assign("/login");
                  }}
                >
                  <SignOut />
                  Sign out
                </Menu.Item>
              )}
              {profile.source && (
                <a className="sourceLink" href={profile.source} target="_blank" rel="noopener noreferrer">{NAME} {version} · Source code</a>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Dialog.Root open={open} onOpenChange={(next) => {
        setOpen(next);
        // Closed without saving, so the colors go back.
        if (!next) { paint(saved); showTheme(saved); }
      }}>
        <Dialog.Portal>
          <Dialog.Backdrop className="shade" />
          <Dialog.Popup
            ref={panel}
            initialFocus={panel}
            className={
              "modal settings " +
              (keys
                ? ""
                : tab === "Administrator"
                  ? "preferences "
                  : "preferences workspaceSettings ") +
              (tab === "File views" && s.enabled && !keys ? "expanded" : "")
            }
          >
            {!keys && tab !== "Administrator" && (
              <nav className="settingRail" aria-label="Settings sections">
                <div>
                  <MagnifyingGlass />
                  <input
                    type="search"
                    placeholder="Search settings"
                    aria-label="Search settings"
                    value={filter}
                    onChange={(e) => filterBy(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && matches.length) {
                        show(matches[0].name);
                        e.currentTarget
                          .closest("nav")
                          ?.parentElement?.querySelector("form")
                          ?.scrollTo(0, 0);
                      }
                    }}
                  />
                </div>
                {matches.map(({ name, icon: Icon }) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={tab === name}
                    onClick={(e) => {
                      show(name);
                      e.currentTarget
                        .closest("nav")
                        ?.parentElement?.querySelector("form")
                        ?.scrollTo(0, 0);
                    }}
                  >
                    <Icon />
                    {name}
                  </button>
                ))}
                {!matches.length && <small>No matching sections</small>}
              </nav>
            )}
            <Dialog.Title>
              {keys ? (
                "Keyboard shortcuts"
              ) : tab === "Administrator" ? (
                "Administrator"
              ) : (
                <>
                  <span>Settings　/　</span>
                  {tab}
                </>
              )}
            </Dialog.Title>
            <Dialog.Close aria-label="Close">
              <X />
            </Dialog.Close>
            {tab === "Administrator" ? (
              <Administrator repaint={(next) => { paint(next); keep(next); showTheme(next); }} />
            ) : keys ? (
              <div className="shortcuts">
                {[
                  ["Search", "Ctrl K"],
                  ["Select all", "Ctrl A"],
                  ["Extend selection", "Shift + arrows"],
                  ["Open or preview", "Enter / Space"],
                  ["Rename", "F2"],
                  ["Move to trash", "Delete"],
                  ["Previous / next preview", "← / →"],
                ].map(([label, key]) => (
                  <div key={key}>
                    {label}
                    <kbd>{key}</kbd>
                  </div>
                ))}
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const r = await fetch("/api/embeds", {
                      method: "PUT",
                      headers: {
                        "content-type": "application/json",
                        "x-host-ui": "1",
                      },
                      body: JSON.stringify({
                        ...s,
                        avatar: draft === picture ? undefined : draft || null,
                      }),
                    });
                    if (!r.ok) throw Error();
                    if (colors.accent !== saved.accent || colors.background !== saved.background) {
                      const painted = await fetch("/api/theme", {
                        method: "PUT",
                        headers: { "content-type": "application/json", "x-host-ui": "1" },
                        body: JSON.stringify({ theme: colors }),
                      });
                      if (!painted.ok) throw Error();
                      keep(colors);
                    }
                    savePicture(draft);
                    changeView(prefs);
                    setOpen(false);
                    window.dispatchEvent(
                      new CustomEvent("embed-setting", { detail: s.enabled }),
                    );
                  } catch {
                    fail("Could not save settings");
                  }
                }}
              >
                {tab === "Account" && (
                  <section>
                    <div className="pictureRow">
                      <div className="picture">
                        {draft ? (
                          <img src={draft} alt="Profile preview" />
                        ) : (
                          <User />
                        )}
                      </div>
                      <div>
                        <b>{profile.name}</b>
                        <small>
                          {profile.demo ? "Local preview" : profile.admin ? "Administrator" : "Member"}
                        </small>
                        <input
                          hidden
                          type="file"
                          ref={picker}
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => {
                            void choose(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => picker.current?.click()}
                        >
                          Change picture
                        </button>
                        {draft && (
                          <button type="button" onClick={() => setDraft("")}>
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                    <small>
                      Use a JPG, PNG or WebP up to 10 MB. Pictures are cropped
                      to a square.
                    </small>
                    <hr />
                    {!profile.demo && <><AccountName name={profile.name} /><hr /></>}
                    <div className="accountInfo">
                      <b>Account access</b>
                      <small>
                        {profile.demo
                          ? "This preview stores files locally. Sign-in and connected accounts are unavailable."
                          : "Manage connected accounts and sign out other devices."}
                      </small>
                      {!profile.demo && (
                        <button type="button" onClick={() => show("Security")}>
                          Manage security
                        </button>
                      )}
                    </div>
                  </section>
                )}
                {tab === "Export" && (
                  <section className="exportFiles">
                    <b>Download your library</b>
                    <small>Includes public and private files, folders and a JSON manifest with original names and checksums. Trash is excluded.</small>
                    <small>The ZIP is unencrypted. Keep it somewhere private and leave this tab open until the download finishes.</small>
                    {profile.demo ? <small>Sign in to export your library.</small> : (
                      <>
                        <a className="primary" href="/api/export" download><DownloadSimple />Download ZIP</a>
                        <a href="/api/admin?export" download>Download inventory only (includes Trash)</a>
                      </>
                    )}
                  </section>
                )}
                {tab === "Import" && <section><Import demo={profile.demo} scope="mine" /></section>}
                {tab === "Short links" && <ShortLinks demo={profile.demo} domain={view.domain} />}
                {tab === "Activity" && <section><Activity demo={profile.demo} scope="mine" /></section>}
                {tab === "Security" && (
                  <Security providers={providers} demo={profile.demo} />
                )}
                {tab === "Dashboard" && (
                  <section className="dashboardPrefs">
                    <b>Appearance</b>
                    <Colors value={colors} change={(next) => { paint(next); showTheme(next); }} />
                    <label className="prefRow">
                      Start page
                      <select
                        value={prefs.start}
                        onChange={(e) =>
                          setPrefs({ ...prefs, start: e.target.value })
                        }
                      >
                        <option value="Files">All files</option>
                        <option>Home</option>
                      </select>
                    </label>
                    <hr />
                    <b>Uploads</b>
                    {(["drop", "paste"] as const).map((key) => (
                      <label className="prefRow" key={key}>
                        {key === "drop" ? "File drops" : "Paste files or text"}
                        <select
                          value={prefs[key]}
                          onChange={(e) =>
                            setPrefs({ ...prefs, [key]: e.target.value })
                          }
                        >
                          <option value="Review">Review first</option>
                          <option value="Instant">Upload immediately</option>
                          <option value="Ignore">Ignore</option>
                        </select>
                      </label>
                    ))}
                    <small>
                      Immediate uploads use your sharing defaults. Pasting in
                      text fields always works normally.
                    </small>
                    <label className="prefRow">
                      Default link domain
                      <select
                        value={prefs.domain}
                        onChange={(e) =>
                          setPrefs({ ...prefs, domain: e.target.value })
                        }
                      >
                        <option value="">Default domain</option>
                        {domains.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </label>

                    <label>
                      <input
                        type="checkbox"
                        checked={!!s.publicUploads}
                        onChange={(e) =>
                          set({ ...s, publicUploads: e.target.checked })
                        }
                      />
                      Create public links for new uploads
                    </label>
                    <small>
                      {profile.demo
                        ? "Preview only. Demo files stay local."
                        : "Anyone with the link can access the file. Existing files stay unchanged."}
                    </small>
                    <details className="optGroup">
                      <summary>Files and previews</summary>
                      <div className="viewerPrefs">
                        <label className="prefRow">
                          File viewer
                          <select
                            value={prefs.viewer}
                            onChange={(e) =>
                              setPrefs({ ...prefs, viewer: e.target.value })
                            }
                          >
                            {["Window", "Fullscreen", "Disabled"].map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select>
                        </label>
                        {(
                          [
                            "extensions",
                            "thumbnails",
                            "adaptive",
                            "muted",
                            "navigation",
                            "warn",
                          ] as const
                        ).map((k, i) => (
                          <label key={k}>
                            <input
                              type="checkbox"
                              disabled={
                                prefs.viewer === "Disabled" &&
                                ["muted", "navigation", "thumbnails"].includes(
                                  k,
                                )
                              }
                              checked={prefs[k]}
                              onChange={(e) =>
                                setPrefs({ ...prefs, [k]: e.target.checked })
                              }
                            />
                            {
                              [
                                "Show file extensions",
                                "Show thumbnails",
                                "Adaptive layout",
                                "Mute autoplay",
                                "Show previous and next buttons",
                                "Confirm before moving files to Trash",
                              ][i]
                            }
                          </label>
                        ))}
                        <small>
                          Folders and bulk selections always require
                          confirmation.
                        </small>
                      </div>
                    </details>
                  </section>
                )}
                <div className="profileBuilder" hidden={tab !== "Uploaders"}>
                  <ShareX demo={profile.demo} />
                </div>
                {tab === "File views" && (
                  <section className="config">
                    <b>Public file pages</b>
                    <label>
                      <input type="checkbox" checked={s.showMime}
                        onChange={e => set({ ...s, showMime: e.target.checked })} />
                      Show MIME type instead of extension
                    </label>
                    <label>
                      <input type="checkbox" checked={s.previewText}
                        onChange={e => set({ ...s, previewText: e.target.checked })} />
                      Preview text, code and Markdown
                    </label>
                    <small>Turning previews off still allows raw access and downloads.</small>
                    <label>Caption below files
                      <input maxLength={240} placeholder="Optional message" value={s.viewCaption}
                        onChange={e => set({ ...s, viewCaption: e.target.value })} />
                    </label>
                    <small>Applies to existing and new file pages. Supports {"{name}, {type} and {size}"}.</small>
                    {s.viewCaption && <label className="prefRow">Alignment
                      <select value={s.captionAlign} onChange={e => set({ ...s, captionAlign: e.target.value })}>
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </select>
                    </label>}
                    <b>Discord previews</b>
                    <label>
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) =>
                          set({ ...s, enabled: e.target.checked })
                        }
                      />
                      Use Discord embeds
                    </label>
                    {!s.enabled ? (
                      <small>
                        New public links open the raw file by default.
                      </small>
                    ) : (
                      <>
                        {(["site", "title", "description"] as const).map(
                          (key, i) => (
                            <label key={key}>
                              {["Site name", "Title", "Description"][i]}
                              <input
                                maxLength={[50, 150, 300][i]}
                                required={i === 1}
                                value={s[key]}
                                onChange={(e) =>
                                  set({ ...s, [key]: e.target.value })
                                }
                              />
                            </label>
                          ),
                        )}
                        <small>
                          Title and description accept{" "}
                          {"{name}, {type}, {size}"}
                        </small>
                        <label>
                          Accent{" "}
                          <input
                            type="color"
                            value={s.color}
                            onChange={(e) =>
                              set({ ...s, color: e.target.value })
                            }
                          />
                          {s.color}
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={s.media}
                            onChange={(e) =>
                              set({ ...s, media: e.target.checked })
                            }
                          />
                          Show media
                        </label>
                      </>
                    )}
                  </section>
                )}{" "}
                {tab === "File views" && s.enabled && (
                  <section className="messagePanel">
                    <b>Message preview</b>
                    <div className="discordPreview">
                      <div className="sender">
                        {draft ? (
                          <img src={draft} alt="" />
                        ) : (
                          <span>{profile.name.slice(0, 1).toUpperCase()}</span>
                        )}
                        {profile.name} <small>Today at 12:49 PM</small>
                      </div>
                      <div className="exampleURL">
                        https://{domains[0]}/s/a8k2p9m
                      </div>
                      <div className="embed" style={{ borderColor: s.color }}>
                        <small>{example.site}</small>
                        <b>{example.title}</b>
                        {example.description}
                        {s.media && <img src="/samples/29.jpg" alt="" />}
                      </div>
                    </div>
                  </section>
                )}
                {!["Uploaders", "Short links", "Import", "Export", "Security", "Activity"].includes(tab) && (
                  <div className="settingsActions">
                    {error}
                    <button
                      type="button"
                      onClick={() => {
                        if (tab === "Dashboard") {
                          setPrefs(initial);
                          paint(s.standard?.theme ?? STANDARD);
                          showTheme(s.standard?.theme ?? STANDARD);
                          set({ ...s, publicUploads: false });
                        } else if (tab === "Account") setDraft(picture);
                        else
                          set({ ...defaults, ...(({ theme: _, ...embed }) => embed)(s.standard ?? { theme: STANDARD }), standard: s.standard, publicUploads: s.publicUploads });
                      }}
                    >
                      {tab === "Account"
                        ? "Undo picture change"
                        : "Reset section"}
                    </button>
                    {/* Before the settings are loaded, saving would replace them with the standard ones. */}
                    <button disabled={loading || !s.standard} className="primary">
                      Save changes
                    </button>
                  </div>
                )}
              </form>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
