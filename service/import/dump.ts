import fs from "node:fs"

type Value = string | number | null
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", "0": "\0", b: "\b", Z: "\x1a" }

/** A small reader for the files mysqldump and phpMyAdmin write. It only looks at tables and rows. */
class Reader {
  at = 0
  constructor(readonly text: string) {}
  /** Skips spaces and comments. */
  gap() {
    for (;;) {
      const c = this.text[this.at]
      if (c === " " || c === "\n" || c === "\r" || c === "\t") this.at++
      else if (c === "#" || this.text.startsWith("-- ", this.at) || this.text.startsWith("--\n", this.at) || this.text.startsWith("--\r", this.at)) {
        const end = this.text.indexOf("\n", this.at)
        this.at = end < 0 ? this.text.length : end + 1
      } else if (this.text.startsWith("/*", this.at)) {
        const end = this.text.indexOf("*/", this.at + 2)
        this.at = end < 0 ? this.text.length : end + 2
      } else return
    }
  }
  take(token: string) {
    this.gap()
    if (this.text.slice(this.at, this.at + token.length).toUpperCase() !== token) return false
    this.at += token.length
    return true
  }
  need(token: string) {
    if (!this.take(token)) throw Error("The database file could not be read.")
  }
  quoted(quote: string) {
    let out = ""
    this.at++
    for (let from = this.at; ; this.at++) {
      const c = this.text[this.at]
      if (c === undefined) throw Error("The database file ends too early.")
      if (c === "\\" && quote === "'") {
        const next = this.text[++this.at]
        out += this.text.slice(from, this.at - 1) + (ESCAPES[next] ?? next)
        from = this.at + 1
      } else if (c === quote) {
        out += this.text.slice(from, this.at)
        if (this.text[this.at + 1] !== quote) {
          this.at++
          return out
        }
        out += quote
        from = ++this.at + 1
      }
    }
  }
  name() {
    this.gap()
    const c = this.text[this.at]
    if (c === "`" || c === '"') return this.quoted(c)
    const found = /[\w$]+/y
    found.lastIndex = this.at
    const word = found.exec(this.text)?.[0]
    if (!word) throw Error("The database file could not be read.")
    this.at += word.length
    return word
  }
  value(): Value {
    this.gap()
    // Text can carry its character set in front, such as _utf8mb4'...'
    const set = /_[a-z0-9]+\s*/iy
    set.lastIndex = this.at
    const prefix = set.exec(this.text)
    if (prefix) this.at += prefix[0].length
    if (this.text[this.at] === "'") return this.quoted("'")
    const plain = /[^\s,()]+/y
    plain.lastIndex = this.at
    const word = plain.exec(this.text)?.[0]
    if (!word) throw Error("The database file could not be read.")
    this.at += word.length
    if (/^null$/i.test(word)) return null
    if (/^0x[0-9a-f]*$/i.test(word)) return Buffer.from(word.slice(2), "hex").toString("utf8")
    const number = Number(word)
    return Number.isSafeInteger(number) ? number : word
  }
  /** Goes past the end of this statement, minding quotes. */
  skip() {
    for (;;) {
      this.gap()
      const c = this.text[this.at]
      if (c === undefined) return
      if (c === "'" || c === '"' || c === "`") this.quoted(c)
      else if (this.at++, c === ";") return
    }
  }
  table() {
    this.take("IF NOT EXISTS")
    let name = this.name()
    if (this.take(".")) name = this.name()
    return name
  }
}

export const isDump = (start: string) => /CREATE TABLE|INSERT INTO|mysqldump|MySQL dump|MariaDB dump|phpMyAdmin/i.test(start)

/** Every table in the file with its columns and rows. */
export function readDump(file: string) {
  const reader = new Reader(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
  const tables = new Map<string, { columns: string[]; rows: Value[][] }>()
  for (;;) {
    reader.gap()
    if (reader.at >= reader.text.length) return tables
    if (reader.take("CREATE TABLE")) {
      const name = reader.table()
      reader.need("(")
      const columns: string[] = []
      for (let done = false; !done; ) {
        reader.gap()
        // Keys and constraints start with a bare word, columns are quoted in every dump tool.
        if (reader.text[reader.at] === "`" || reader.text[reader.at] === '"') columns.push(reader.name())
        for (let depth = 0; ; ) {
          reader.gap()
          const c = reader.text[reader.at]
          if (c === undefined) throw Error("The database file ends too early.")
          if (c === "'" || c === '"' || c === "`") {
            reader.quoted(c)
            continue
          }
          reader.at++
          if (c === "(") depth++
          else if (c === ")" && depth-- === 0) {
            done = true
            break
          } else if (c === "," && !depth) break
        }
      }
      tables.set(name, { columns, rows: [] })
      reader.skip()
    } else if (reader.take("INSERT INTO") || reader.take("INSERT IGNORE INTO")) {
      const name = reader.table()
      const table = tables.get(name)
      let columns = table?.columns
      if (reader.take("(")) {
        columns = []
        do columns.push(reader.name())
        while (reader.take(","))
        reader.need(")")
      }
      if (!columns?.length) throw Error("The database file has rows without a table.")
      reader.need("VALUES")
      const places = table ? columns.map((column) => table.columns.indexOf(column)) : columns.map((_, i) => i)
      const target = table ?? { columns, rows: [] }
      if (!table) tables.set(name, target)
      do {
        reader.need("(")
        const row: Value[] = target.columns.map(() => null)
        let i = 0
        do {
          const value = reader.value()
          if (places[i] >= 0) row[places[i]] = value
          i++
        } while (reader.take(","))
        reader.need(")")
        if (i !== columns.length) throw Error("The database file could not be read.")
        target.rows.push(row)
      } while (reader.take(","))
      reader.skip()
    } else reader.skip()
  }
}
