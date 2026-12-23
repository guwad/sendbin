export function readerKind(name: string, type: string) {
  if (type.startsWith("image/")) return "image"
  if (type.startsWith("video/")) return "video"
  if (type.startsWith("audio/") || /\.(mp3|wav|flac|ogg|m4a|opus|aac)$/i.test(name)) return "audio"
  if (type.startsWith("text/") || /\.(md|markdown|mdown|txt|log|json|csv|tsv|ini|toml|ya?ml|xml|css|js|jsx|tsx?|py|sql|sh|rs|go|c|cpp|java|html?)$/i.test(name)) return "text"
  return ""
}

export function suffix(name: string) {
  return name.match(/\.[a-z0-9]{1,12}$/i)?.[0] || ""
}

export function fileIcon(name: string, type: string) {
  const ext = suffix(name).slice(1).toLowerCase()
  const kind = readerKind(name,type)
  if (/^(exe|msi|apk|dmg|appimage)$/.test(ext)) return "app-window"
  if (/^(rar|7z|gz|tar|bz2|xz)$/.test(ext)) return "file-archive"
  if (/^(js|ts|css|py|json|html|sh|sql|xml)$/.test(ext)) return "file-code"
  if (/^(jpg|png|zip|md|xls|ppt|doc|pdf|csv)$/.test(ext)) return "file-"+ext
  if (/^(xlsx|docx|pptx)$/.test(ext)) return "file-"+ext.slice(0,-1)
  return kind ? "file-"+kind : "file"
}
