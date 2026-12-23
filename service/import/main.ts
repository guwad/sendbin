import { NAME } from "../../app/brand"
import { closePool } from "../../db/runtime"
import { importPerson, type Person } from "./core"
import { needs, readSource, type Service } from "./sources"

const USAGE = `Bring files and links from another service into ${NAME}.
The same is available in the dashboard, under Administrator > Import and Settings > Import.

  import zipline    EXPORT.json  UPLOADS_FOLDER    Zipline 4
  import xbackbone  DATABASE.db  STORAGE_FOLDER    XBackBone 3 or 4 with SQLite
  import chibisafe  DATABASE.db  UPLOADS_FOLDER    Chibisafe 7
  import folder     FOLDER       --to EMAIL        Any folder of files, or an unpacked ZIP
  import links      LINKS.csv    --to EMAIL        Short links from YOURLS, Shlink and others

Who gets what, for services with several users:
  --user NAME=EMAIL   Put this user's files into the ${NAME} account with that email. Repeat for more.
  --everyone          Use the email addresses stored in the other service, where it has them.

Accounts that do not exist yet are created, and you get a link to set each password.
Add --dry-run to see what would happen without changing anything. Running an import again is safe.`

export async function run(args: string[], log: (line: string) => void = console.log) {
  const [service, ...rest] = args
  const paths: string[] = []
  const chosen = new Map<string, string>()
  let to = ""
  let everyone = false
  let dryRun = false
  const email = (value = "") => {
    if (!/^[^@\s]+@[^@\s]+$/.test(value)) throw Error("Not an email address: " + (value || "(empty)"))
    return value
  }
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--dry-run") dryRun = true
    else if (rest[i] === "--everyone") everyone = true
    else if (rest[i] === "--to") to = email(rest[++i])
    else if (rest[i] === "--user") {
      const value = rest[++i] ?? ""
      const split = value.lastIndexOf("=")
      if (split < 1) throw Error("Use --user NAME=EMAIL")
      chosen.set(value.slice(0, split).toLowerCase(), email(value.slice(split + 1)))
    } else if (rest[i].startsWith("--")) throw Error("Unknown option " + rest[i] + "\n\n" + USAGE)
    else paths.push(rest[i])
  }

  let people: Person[]
  const wanted = service === "zip" ? undefined : needs[service as Service]
  if (!wanted || paths.length !== Number(wanted.source) + Number(wanted.folder)) throw Error(USAGE)
  if (paths.length === 2) people = readSource(service as Service, paths[0], paths[1])
  else {
    if (!to) throw Error("Add --to EMAIL to choose the account")
    const [person] = readSource(service as Service, paths[0], paths[0])
    people = [{ ...person, name: to.split("@")[0], email: to }]
    everyone = true
  }

  for (const name of chosen.keys())
    if (!people.some((person) => person.name.toLowerCase() === name)) throw Error("There is no user called " + name)

  for (const person of people) {
    const target = chosen.get(person.name.toLowerCase()) ?? (everyone ? person.email : undefined)
    log(
      `${person.name}: ${person.files.length} files, ${person.folders.length} folders, ${person.links.length} short links` +
        (target ? ", going to " + target : `. Left out, add --user "${person.name}=EMAIL" to include them.`),
    )
    if (!target) continue
    for (const note of person.notes.slice(0, 50)) log("  " + note)
    if (person.notes.length > 50) log(`  and ${person.notes.length - 50} more like these`)
    if (dryRun) continue
    const { link } = await importPerson(person, target, { log, byOwner: true })
    if (link) log("  Set the password within 7 days: " + link)
  }
  if (dryRun) log("Nothing was changed.")
}

if (process.argv[1]?.endsWith("import.mjs"))
  run(process.argv.slice(2))
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
    .finally(closePool)
