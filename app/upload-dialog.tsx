"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { UploadSimple, X } from "@phosphor-icons/react";
import {
  type UploadOptions,
  NAME_FORMAT_OPTIONS,
  EXPIRY_OPTIONS,
  COMPRESSION_FORMAT_OPTIONS,
} from "./upload-options";
export type Options = UploadOptions & {
  parent?: string;
  favorite?: string;
  visibility?: "private" | "public";
};
export const Choices = createContext<{
  folders: { id: string; name: string }[];
  domains: string[];
  raw: boolean;
}>({ folders: [], domains: [], raw: false });
export function fields(o: Options) {
  return Object.fromEntries(
    Object.entries(o)
      .filter(([k, v]) => k !== "password" && v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  );
}
export function OptionsForm({
  value: o,
  onChange,
  images = true,
  single = true,
}: {
  value: Options;
  onChange: (o: Options) => void;
  images?: boolean;
  single?: boolean;
}) {
  const { folders, domains, raw } = useContext(Choices);
  function bind(key: keyof Options, numeric = false) {
    return {
      value: String(o[key] ?? ""),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        onChange({
          ...(key === "visibility" && e.target.value === "private"
            ? {
                parent: o.parent,
                favorite: o.favorite,
                compression: o.compression,
                compressionFormat: o.compressionFormat,
              }
            : o),
          [key]: e.target.value
            ? numeric
              ? Number(e.target.value)
              : e.target.value
            : undefined,
        }),
    };
  }
  return (
    <div className="uploadFields">
      <label>
        Folder
        <select {...bind("parent")}>
          <option value="root">All files</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Access
        <select {...bind("visibility")}>
          <option value="">Use settings</option>
          <option value="private">Private</option>
          <option value="public">Anyone with link</option>
        </select>
      </label>
      {o.visibility !== "private" && (
        <details className="wide optGroup">
          <summary>
            Link options
            {o.slug ||
            o.password ||
            o.expires ||
            o.maxViews ||
            o.domain ||
            o.format ||
            o.embedMode
              ? " · Custom"
              : ""}
          </summary>
          <div className="uploadFields">
            <>
              <label>
                Link style
                <select {...bind("embedMode")}>
                  <option value="">Default ({raw ? "raw" : "embed"})</option>
                  <option value="default">Embed</option>
                  <option value="none">No embed · raw</option>
                </select>
              </label>
              <label>
                Domain
                <select {...bind("domain")}>
                  {domains.map((d, i) => (
                    <option value={i ? d : ""} key={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name format
                <select disabled={!!o.slug} {...bind("format")}>
                  {NAME_FORMAT_OPTIONS.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label.split(" (")[0]}
                    </option>
                  ))}
                </select>
              </label>
              {single && (
                <label>
                  Custom URL ending
                  <input
                    placeholder="Optional"
                    pattern="[a-zA-Z0-9_\-]{2,64}"
                    maxLength={64}
                    {...bind("slug")}
                  />
                </label>
              )}
              <label>
                Link expiry
                <select {...bind("expires", true)}>
                  {EXPIRY_OPTIONS.map((v) => (
                    <option key={v.value} value={v.ms ?? ""}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Max views
                <input
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  {...bind("maxViews", true)}
                />
              </label>
              <label className="wide">
                Link password
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="Optional"
                  {...bind("password")}
                />
              </label>
              {!o.visibility && (
                <small className="wide">
                  Link options apply only to public uploads.
                </small>
              )}
            </>
          </div>
        </details>
      )}
      {images && (
        <details className="wide optGroup">
          <summary>
            Image compression{o.compression ? " · " + o.compression + "%" : ""}
          </summary>
          <div className="uploadFields">
            <label>
              Compression (%)
              <input
                type="number"
                min="1"
                max="99"
                placeholder="Original"
                {...bind("compression", true)}
              />
            </label>
            <label>
              Image format
              <select {...bind("compressionFormat")}>
                {COMPRESSION_FORMAT_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.value === "default" ? "Auto" : v.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      )}
    </div>
  );
}
export function UploadDialog({
  initial,
  close,
  send,
}: {
  initial: { files: File[]; opts: Options };
  close: () => void;
  send: (files: File[], opts: Options) => void;
}) {
  const [files, set] = useState(initial.files),
    [opts, change] = useState(initial.opts);
  function append(list: FileList) {
    const added = Array.from(list);
    set((old) => old.concat(added));
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (e.clipboardData?.files.length) {
        e.preventDefault();
        append(e.clipboardData.files);
      }
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, []);
  return (
    <Dialog.Root
      defaultOpen
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="shade" />
        <Dialog.Popup className="modal uploader">
          <Dialog.Title>Upload files</Dialog.Title>
          <Dialog.Close aria-label="Close">
            <X />
          </Dialog.Close>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(files, {
                ...opts,
                slug: files.length === 1 ? opts.slug : undefined,
              });
              close();
            }}
          >
            <label
              className={"fileDrop" + (files.length ? " compact" : "")}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                append(e.dataTransfer.files);
              }}
            >
              <UploadSimple size={22} />
              {files.length ? "Add files" : "Choose files or drop them here"}
              <small>Ctrl + V</small>
              <input
                hidden
                type="file"
                multiple
                onChange={(e) => {
                  if (e.target.files) append(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
            {!!files.length && (
              <>
                {opts.favorite && <span>Added to Favorites after upload</span>}
                <div className="picked">
                  {files.map((f, i) => (
                    <div key={i}>
                      <span>{f.name}</span>
                      <button
                        type="button"
                        aria-label="Remove file"
                        onClick={() => set(files.filter((_, j) => i !== j))}
                      >
                        <X />
                      </button>
                    </div>
                  ))}
                </div>
                <OptionsForm
                  images={files.some(
                    (f) =>
                      f.type.startsWith("image/") && f.type !== "image/gif",
                  )}
                  single={files.length === 1}
                  value={opts}
                  onChange={change}
                />
                <button className="primary">
                  Upload {files.length} {files.length === 1 ? "file" : "files"}
                </button>
              </>
            )}
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
