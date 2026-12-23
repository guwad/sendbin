import { brandSlug } from "../../brand";

/** Files above this go in pieces, because proxies such as Cloudflare refuse large requests. */
const PIECE = 50 * 1048576;
/** Keeps backslashes, so the script below looks exactly like what people download. */
const sh = String.raw;

const capture = sh`tmp=$(mktemp -d)
trap 'rm -f "$tmp/capture.png"; rmdir "$tmp"' EXIT
file="$tmp/capture.png"
flameshot gui --raw > "$file"
[[ -s "$file" ]] || exit 1`;

const argument = () => sh`if [[ $# != 1 || ! -f "$1" || ! -r "$1" ]]; then
  echo "Usage: bash ${brandSlug()}-shell.sh FILE" >&2
  exit 2
fi
file=$1`;

const inPieces = (address: string, metadata: string) => sh`
size=$(wc -c < "$file" | tr -d ' ')
if (( size > ${PIECE} )); then
  answer=$(mktemp)
  trap 'rm -f "$answer"' EXIT
  field() { tr -d '\r' < "$answer" | { grep -i "^$1:" || true; } | tail -n 1 | sed 's/^[^:]*: *//'; }
  name=$(printf '%s' "$(basename -- "$file")" | base64 | tr -d '\n')
  mime=$(printf '%s' "$type" | base64 | tr -d '\n')
  curl -q -fsS -o /dev/null -D "$answer" -X POST --header @<(send) \
    -H 'Tus-Resumable: 1.0.0' -H "Upload-Length: $size" \
    -H "Upload-Metadata: filename $name,filetype $mime${metadata}" '${address}'
  place='${new URL(address).origin}'$(field location)
  offset=0
  tries=0
  while (( offset < size )); do
    if { tail -c +$(( offset + 1 )) -- "$file" || true; } 2>/dev/null | head -c ${PIECE} |
      curl -q -fsS -o /dev/null -D "$answer" -X PATCH --header @<(send) -H 'Tus-Resumable: 1.0.0' \
        -H 'Content-Type: application/offset+octet-stream' -H "Upload-Offset: $offset" --data-binary @- "$place"; then
      tries=0
    else
      (( ++tries < 6 )) || { echo "Upload failed" >&2; exit 1; }
      sleep $(( tries * 2 ))
      # Asks how much arrived, then carries on from there.
      curl -q -fsS -o /dev/null -D "$answer" -I --header @<(send) -H 'Tus-Resumable: 1.0.0' "$place" || continue
    fi
    offset=$(field upload-offset)
    if [[ -t 2 ]]; then printf '\r%s%%' $(( offset * 100 / size )) >&2; fi
  done
  if [[ -t 2 ]]; then printf '\r' >&2; fi
  field x-host-url
  exit
fi
`;

/** chunks: the address for uploads in pieces, or nothing when whole files can be sent directly. */
export function uploaderScript(url: string, headers: Record<string, string>, screenshot: boolean, chunks?: string) {
  const lines = Object.entries(headers).map(([key, value]) => key + ": " + value);
  if (lines.some((line) => /[\r\n]/.test(line))) throw Error("Invalid header");
  const query = [...new URL(url).searchParams];
  if (headers["X-Host-Lock"]) query.push(["locked", "1"]);
  const metadata = query.map(([key, value]) => "," + key + " " + Buffer.from(value).toString("base64")).join("");
  const quote = (value: string) => value.replaceAll("'", "%27");
  return sh`#!/usr/bin/env bash
set -euo pipefail
umask 077
command -v python3 >/dev/null || { echo "Python 3 required" >&2; exit 1; }
send() { cat <<'HOST_HEADERS'
${lines.join("\n")}
HOST_HEADERS
}
${screenshot ? capture : argument()}
type=$(python3 -c 'import mimetypes,sys; print(mimetypes.guess_type(sys.argv[1])[0] or "application/octet-stream")' "$file")
${chunks && !screenshot ? inPieces(quote(chunks), metadata) : ""}escaped=$(printf '%s' "$file" | sed 's/[\\"]/\\&/g')
result=$(curl -q -fsS --header @<(send) --form "file=@\"$escaped\";type=$type" '${quote(url)}')
printf '%s' "$result" | python3 -c 'import json,sys; print(json.load(sys.stdin)["url"])'
`;
}
