import { useState } from "react";

export type BucketFields = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };
const providers = {
  r2: { name: "Cloudflare R2", endpoint: "https://ACCOUNT_ID.r2.cloudflarestorage.com", region: "auto" },
  b2: { name: "Backblaze B2", endpoint: "https://s3.us-west-004.backblazeb2.com", region: "us-west-004" },
  aws: { name: "Amazon S3", endpoint: "https://s3.us-east-1.amazonaws.com", region: "us-east-1" },
  other: { name: "Another S3 service", endpoint: "https://s3.example.com", region: "us-east-1" },
};
type Provider = keyof typeof providers;
const guess = (endpoint?: string): Provider =>
  !endpoint ? "r2" : /r2\.cloudflarestorage/.test(endpoint) ? "r2" : /backblazeb2/.test(endpoint) ? "b2" : /amazonaws/.test(endpoint) ? "aws" : "other";

/** The details of a bucket. A saved secret is never sent back, so it can stay empty. */
export function useBucket(saved?: Partial<BucketFields> | null) {
  const [fields, fill] = useState<BucketFields>({
    endpoint: saved?.endpoint ?? "", region: saved?.region ?? "", bucket: saved?.bucket ?? "",
    accessKeyId: saved?.accessKeyId ?? "", secretAccessKey: "",
  });
  const [provider, choose] = useState<Provider>(guess(saved?.endpoint));
  const value = { ...fields, region: fields.region || providers[provider].region };
  return { fields, fill, provider, choose, value, known: !!saved };
}

export function BucketForm({ state, disabled }: { state: ReturnType<typeof useBucket>; disabled?: boolean }) {
  const { fields, fill, provider, choose, known } = state;
  const hint = providers[provider];
  const rows = [
    ["endpoint", "Address (endpoint)", hint.endpoint, "url"],
    ["region", "Region", hint.region, "text"],
    ["bucket", "Bucket name", "my-files", "text"],
    ["accessKeyId", "Access key ID", "", "text"],
    ["secretAccessKey", "Secret access key", known ? "Saved. Leave empty to keep it" : "", "password"],
  ] as const;
  return (
    <div className="bucketForm">
      <label>Provider
        <select value={provider} disabled={disabled} onChange={(e) => choose(e.target.value as Provider)}>
          {Object.entries(providers).map(([key, { name }]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {rows.filter(([key]) => key !== "region" || provider !== "r2").map(([key, label, placeholder, type]) => (
        <label key={key}>{label}
          <input type={type} value={fields[key]} placeholder={placeholder} disabled={disabled} autoComplete="off" spellCheck={false}
            data-1p-ignore data-lpignore="true"
            onChange={(e) => fill({ ...fields, [key]: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
        </label>
      ))}
    </div>
  );
}
