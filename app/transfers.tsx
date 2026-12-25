import { fields } from "./upload-dialog";
import { useRef, useState, useEffect } from "react";
import { Upload as TusUpload } from "tus-js-client";
import { X, Pause, Play, ArrowClockwise, Check, UploadSimple } from "@phosphor-icons/react";
import type { UploadOptions } from "./upload-options";

const MB = 1024 * 1024;
/** Waits out about two minutes without a connection. It starts over whenever something got through again. */
export const patient = {
  retryDelays: [0, 1000, 3000, 5000, 10000, 20000, 30000, 45000],
  // Also while the browser says it is offline, where the library would give up at once.
  onShouldRetry(error: Error) {
    const res = (error as { originalResponse?: { getStatus(): number; getBody?(): string } | null }).originalResponse;
    const status = res?.getStatus() ?? 0;
    if (status === 409 && res?.getBody?.() === "slug-taken") return false;
    return status < 400 || status >= 500 || status === 409 || status === 423;
  },
};
/** Where a failed upload can go on. What already arrived counts towards the storage limit until it is used or removed. */
export const resumeAt = (url?: string | null, status?: number) =>
  status === 404 || status === 410 ? undefined : url || undefined;
export const fmt = (n: number) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(2) + " GB"
    : n >= 1048576
      ? (n / 1048576).toFixed(1) + " MB"
      : n > 1024
        ? Math.round(n / 1024) + " KB"
        : n + " B";
function remaining(seconds: number) {
  if (seconds < 60) return Math.max(1, Math.round(seconds)) + " sec left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + " min left";
  return Math.floor(minutes / 60) + " hr " + (minutes % 60) + " min left";
}
/** Describes progress from the last ten seconds, at most twice a second. */
function meter(show: (patch: { percent: number; detail: string }) => void) {
  const seen: [number, number][] = [];
  let shown = 0;
  return (sent: number, total: number) => {
    const now = performance.now();
    seen.push([now, sent]);
    while (seen.length > 2 && now - seen[0][0] > 10000) seen.shift();
    if (!total || (now - shown < 500 && sent < total)) return;
    shown = now;
    const [start, from] = seen[0];
    const rate = now - start > 1000 ? ((sent - from) / (now - start)) * 1000 : 0;
    show({
      percent: Math.round((sent / total) * 100),
      detail:
        fmt(sent) + " of " + fmt(total) +
        (rate > 0 && sent < total
          ? " · " + fmt(Math.round(rate)) + "/s · " + remaining((total - sent) / rate)
          : ""),
    });
  };
}
type Job = {
  reason?: string;
  resumeUrl?: string;
  privateOnly: boolean;
  opts?: UploadOptions;
  file: File;
  parent: string;
  id: number;
  percent: number;
  detail?: string;
  status: "Waiting" | "Uploading" | "Paused" | "Saved" | "Failed" | "Canceled";
};
export function useTransfers(refresh: () => Promise<void>, initialChunk: number) {
  const chunk = useRef(initialChunk);
  useEffect(() => {
    const changed = (e: Event) => { chunk.current = (e as CustomEvent).detail; };
    window.addEventListener("chunk-setting", changed);
    return () => window.removeEventListener("chunk-setting", changed);
  }, []);
  const [jobs, set] = useState<Job[]>([]),
    [mini, collapse] = useState(false);
  const seq = useRef(0),
    running = useRef(new Map<number, { abort: () => void; pause?: () => void }>());
  function upload(
    files: FileList | File[],
    parent: string,
    privateOnly = false,
    opts?: UploadOptions,
  ) {
    const arr = Array.from(files);
    const additions = arr.map((file, idx) => ({
      privateOnly,
      opts: opts
        ? {
            ...opts,
            slug:
              arr.length === 1 && idx === 0
                ? opts.slug?.trim() || undefined
                : undefined,
          }
        : undefined,
      file,
      parent,
      id: ++seq.current,
      percent: 0,
      status: "Waiting" as const,
    }));
    set((old) => [...additions, ...old.filter((j) => j.status !== "Saved")]);
    collapse(false);
  }
  function update(id: number, patch: Partial<Job>) {
    set((old) => old.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }
  useEffect(() => {
    // Several small files at once, because each one mostly waits for the server. Large ones fill the connection alone.
    const next = jobs
      .filter((j) => j.status === "Waiting" && !running.current.has(j.id))
      .sort((a, b) => a.id - b.id)[0];
    const busy = jobs.filter((j) => running.current.has(j.id));
    const large = (j: Job) => j.file.size > 20 * MB;
    if (!next || busy.length >= 4 || (busy.length && (large(next) || busy.some(large)))) return;
    const { id, file, parent } = next;
    function finish(status: Job["status"]) {
      running.current.delete(id);
      update(id, { status });
      if (status === "Saved") void refresh().catch(() => {});
    }
    function failure(code?: number, reason?: string) {
      return code === 413
        ? reason === "storage-limit"
          ? "Storage full"
          : reason === "file-limit"
            ? "File limit reached"
            : reason === "disk-full" ? "Server is full"
            : "File too large"
        : code === 415
          ? "Blocked file type"
          : code === 409
            ? "Link already used"
            : undefined;
    }
    function startXhr() {
      const req = new XMLHttpRequest();
      running.current.set(id, { abort: () => req.abort() });
      req.open(
        "POST",
        "/api/library?" +
          new URLSearchParams({
            name: file.name,
            parent,
            ...(next.privateOnly ? { visibility: "private" } : {}),
            ...fields(next.opts || {}),
          }),
      );
      req.setRequestHeader("x-host-ui", "1");
      if (next.opts?.password)
        req.setRequestHeader(
          "x-host-lock",
          encodeURIComponent(next.opts.password),
        );
      req.upload.onprogress = (e) => {
        progress(e.loaded, e.total);
      };
      req.onload = () => {
        update(id, { reason: failure(req.status, req.responseText) });
        finish(req.status === 200 ? "Saved" : "Failed");
      };
      req.onerror = () => finish("Failed");
      req.onabort = () => finish("Canceled");
      req.send(file);
    }

    const progress = meter((patch) => update(id, patch));
    update(id, { status: "Uploading", detail: undefined });
    // An upload already started in chunks has to finish that way.
    if (next.resumeUrl || (chunk.current && file.size >= 5 * MB)) {
      const tus = new TusUpload(file, {
        endpoint: "/api/tus",
        headers: next.opts?.password
          ? { "X-Host-Lock": encodeURIComponent(next.opts.password) }
          : {},
        uploadUrl: next.resumeUrl || null,
        storeFingerprintForResuming: false,
        chunkSize: (chunk.current || 25) * MB,
        ...patient,
        metadata: {
          ...fields(next.opts || {}),
          ...(next.opts?.password ? { locked: "1" } : {}),
          filename: file.name,
          filetype: file.type || "application/octet-stream",
          parent,
          ...(next.privateOnly ? { visibility: "private" } : {}),
        },
        onUploadUrlAvailable() {
          update(id, { resumeUrl: tus.url || undefined });
        },
        onProgress(uploaded, total) {
          progress(uploaded, total || 0);
        },
        onSuccess() {
          finish("Saved");
        },
        onError(err) {
          // Fallback to XHR if /api/tus is not mounted in local Next-only demo mode
          const response = (
            err as { originalResponse?: { getStatus?: () => number; getBody?: () => string } }
          )?.originalResponse;
          const status = response?.getStatus?.();
          if (!tus.url && (status === 404 || status === 405)) {
            startXhr();
            return;
          }
          update(id, {
            reason: failure(status, response?.getBody?.()),
            resumeUrl: resumeAt(tus.url, status),
          });
          finish("Failed");
        },
      });
      running.current.set(id, {
        pause: () => {
          if (!tus.url) return;
          const url = tus.url;
          void tus.abort(false).then(() => {
            update(id, { resumeUrl: url });
            finish("Paused");
          }, () => finish("Failed"));
        },
        abort: () => {
          void tus
            .abort(true)
            .catch(() => {})
            .finally(() => {
              update(id, { resumeUrl: undefined });
              finish("Canceled");
            });
        },
      });
      tus.start();
    } else {
      startXhr();
    }
  }, [jobs, refresh]);
  const saved = jobs.filter((j) => j.status === "Saved").length;
  useEffect(() => {
    if (!saved || saved !== jobs.length) return;
    const timer = setTimeout(
      () => set((old) => old.filter((j) => j.status !== "Saved")),
      3500,
    );
    return () => clearTimeout(timer);
  }, [jobs, saved]);
  const pending = jobs.some(
    (j) => j.status === "Waiting" || j.status === "Uploading" || j.status === "Paused",
  );
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
  const panel = jobs.length > 0 && (
    <div className="transfers" onClick={(e) => e.stopPropagation()}>
      <div>
        <button aria-expanded={!mini} onClick={() => collapse(!mini)}>
          <UploadSimple />
          Uploads · {saved}/{jobs.length} saved
        </button>
        {!pending && (
          <button aria-label="Dismiss uploads" onClick={() => {
            // What already arrived counts towards the storage limit until it is removed.
            for (const j of jobs) if (j.status === "Failed" && j.resumeUrl) void TusUpload.terminate(j.resumeUrl).catch(() => {});
            set([]);
          }}>
            <X />
          </button>
        )}
      </div>
      {!mini && (
        <section>
          {jobs.map((j) => {
            const active = j.status === "Uploading",
              retry = j.status === "Failed" || j.status === "Canceled";
            const paused = j.status === "Paused";
            const canPause = active && j.resumeUrl && running.current.get(j.id)?.pause && j.percent < 100;
            return (
              <div key={j.id} className={paused || canPause ? "resumable" : undefined}>
                <span title={j.file.name}>{j.file.name}</span>
                <small>
                  {active
                    ? j.percent === 100
                      ? "Saving"
                      : j.percent + "%"
                    : j.status === "Failed" && j.reason
                      ? j.reason
                      : j.status}
                </small>
                {paused ? (
                  <button aria-label={"Resume " + j.file.name} title="Resume"
                    onClick={() => update(j.id, { status: "Waiting" })}>
                    <Play />
                  </button>
                ) : canPause ? (
                  <button aria-label={"Pause " + j.file.name} title="Pause"
                    onClick={() => running.current.get(j.id)?.pause?.()}>
                    <Pause />
                  </button>
                ) : null}
                {j.status === "Saved" ? (
                  <Check />
                ) : retry ? (
                  <button
                    aria-label={"Retry " + j.file.name}
                    onClick={() =>
                      update(j.id, {
                        status: "Waiting",
                        reason: undefined,
                        percent: 0,
                      })
                    }
                  >
                    <ArrowClockwise />
                  </button>
                ) : (
                  <button
                    aria-label={"Cancel " + j.file.name}
                    onClick={() => {
                      if (active) return running.current.get(j.id)?.abort();
                      if (j.resumeUrl) void TusUpload.terminate(j.resumeUrl).catch(() => {});
                      update(j.id, { status: "Canceled", resumeUrl: undefined });
                    }}
                  >
                    <X />
                  </button>
                )}
                {(active || paused) && (
                  <progress
                    aria-label={j.file.name}
                    max={100}
                    value={j.percent}
                  />
                )}
                {active && j.detail && j.percent < 100 && (
                  <small className="transferDetail">{j.detail}</small>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
  return { upload, panel };
}
