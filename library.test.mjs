import {execFileSync} from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import assert from "node:assert/strict"
import { pathToFileURL } from "node:url"
const root = process.cwd()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "host-test-"))
try {
  fs.mkdirSync(path.join(tmp, ".library"))
  fs.writeFileSync(path.join(tmp, ".library/index.json"), "[]")
  process.chdir(tmp)
  const { GET, POST, PATCH } = await import(
    pathToFileURL(path.join(root, "app/api/library/storage.ts"))
  )
  const headers = { host: "localhost", "x-host-ui": "1" }
  const url = "http://localhost/api/library"
  const upload = () =>
    POST(
      new Request(url + "?name=example.txt", {
        method: "POST",
        body: "0123456789",
        headers,
      }),
    )
  const { id } = await (await upload()).json()
  const saved = JSON.parse(fs.readFileSync(".library/index.json", "utf8"))
  assert.match(saved.find(item => item.id === id).name, /^[A-Za-z0-9]{6}\.txt$/)
  assert.equal((await upload()).status, 200)
  assert.equal(fs.readdirSync(".library").length, 2)
  assert.equal(
    (await (await GET(new Request(url, { headers }))).json()).length,
    2,
  )
  const range = await GET(
    new Request(url + "?id=" + id, {
      headers: { ...headers, range: "bytes=2-6" },
    }),
  )
  assert.equal(range.status, 206)
  assert.equal(await range.text(), "23456")
  if (process.env.TEST_POSTERS) {
    const clip=execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=c=blue:s=640x360:d=0.2","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"])
    const result=await POST(new Request(url+"?name=clip.mp4",{method:"POST",headers:{...headers,"content-type":"video/mp4"},body:clip}))
    const item=await result.json()
    const poster=()=>GET(new Request(url+"?thumb=1&id="+item.id,{headers}))
    for(const response of await Promise.all([poster(),poster()])){
      assert.equal(response.headers.get("content-type"),"image/webp")
      assert.equal(Buffer.from(await response.arrayBuffer()).toString("ascii",8,12),"WEBP")
    }
    assert.equal(fs.readdirSync(".library/.thumbs").length,1)
    console.log("FFmpeg poster and cache checks passed")
  }
  const jpg = fs.readFileSync(path.join(root,"public/samples/29.jpg"))
  for (let i=0;i<2;i++) await POST(new Request(url+"?name=sample.jpg",{method:"POST",headers:{...headers,"content-type":"image/jpeg"},body:jpg}))
  const index=".library/index.json"
  const entries=JSON.parse(fs.readFileSync(index))
  entries.push({id:"trash-dir",type:"folder",trash:true,parent:"root"},
    {id:"hidden",parent:"trash-dir",type:"image/png",blob:"1".repeat(64)})
  fs.writeFileSync(index,JSON.stringify(entries))
  const run=()=>JSON.parse(execFileSync(process.execPath,["--experimental-strip-types",path.join(root,"service/previews.ts")],{encoding:"utf8",env:{...process.env,HOST_LOCAL_DEMO:"1",HOST_DATABASE_URL:""}}))
  if(process.env.TEST_POSTERS)fs.unlinkSync(".library/.thumbs/"+entries.find(e=>e.type==="video/mp4").blob+".webp")
  const posters=Number(!!process.env.TEST_POSTERS)
  assert.deepEqual(run(),{generated:1+posters,cached:0,failed:0})
  assert.deepEqual(run(),{generated:0,cached:posters+1,failed:0})
  assert.deepEqual(JSON.parse(fs.readFileSync(index)),entries)
  console.log("Preview worker, deduplication, trash exclusion and cache reuse passed")
  console.log("Upload, deduplication and range checks passed")
  // Node.js would cut off uploads after five minutes
  const patient=execFileSync(process.execPath,["--import",pathToFileURL(path.join(root,"service/patient.mjs")).href,"-e",
    "console.log(require('http').createServer().requestTimeout, typeof fetch)"],{encoding:"utf8"})
  assert.equal(patient.trim(),"86400000 function")

  // Blocked extensions hold on rename and image format conversion
  fs.writeFileSync(".library/rules.json", JSON.stringify({ blocked: ["exe", "png"] }))
  try {
    const rename = await PATCH(new Request(url, {
      method: "PATCH",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ action: "rename", ids: [id], value: "tool.exe" }),
    }))
    assert.equal(rename.status, 415)
    assert.equal((await POST(new Request(url + "?name=pic.jpg&compression=50&compressionFormat=exe", {
      method: "POST", headers: { ...headers, "content-type": "image/jpeg" }, body: jpg,
    }))).status, 400)
    assert.equal((await POST(new Request(url + "?name=pic.jpg&compression=50&compressionFormat=png", {
      method: "POST", headers: { ...headers, "content-type": "image/jpeg" }, body: jpg,
    }))).status, 415)
    // A random name takes over the ending, also from a name that only seems to have none
    for (const name of ["tool.exe", "tool.exe/", "tool.exe//"])
      assert.equal((await POST(new Request(url + "?name=" + encodeURIComponent(name), {
        method: "POST", headers: { ...headers, "content-type": "text/plain" }, body: "x",
      }))).status, 415, name)
    // Windows and some browsers drop dots and spaces at the end, which brings the blocked ending back
    const named = async (name) => (await POST(new Request(url + "?format=name&name=" + encodeURIComponent(name), {
      method: "POST", headers: { ...headers, "content-type": "text/plain" }, body: "x",
    }))).status
    for (const name of ["tool.exe.", "TOOL.EXE. .", "tool.exe/", "tool.exe\\", "tool.exe./"]) assert.equal(await named(name), 415, name)
    for (const name of ["about.exe.txt", "exe", "Wait....", "my.exe notes", "archive.tar.gz"]) assert.equal(await named(name), 200, name)
    // Values that older upload configs may contain keep working
    const convert = async (query) => {
      const r = await POST(new Request(url + "?name=pic.jpg&format=name&" + query, {
        method: "POST", headers: { ...headers, "content-type": "image/jpeg" }, body: jpg,
      }))
      return r.ok ? (await r.json()).extension : r.status
    }
    assert.equal(await convert("compression=50&compressionFormat=jpeg"), ".jpg")
    assert.equal(await convert("compressionFormat=WebP"), ".webp")
    assert.equal(await convert("compressionFormat=original"), ".jpg")
    // A file from before the rule can still get another name, but not another blocked ending
    const rows = JSON.parse(fs.readFileSync(index, "utf8"))
    rows.push({ id: "old-exe", name: "setup.exe", parent: "root", size: 1, time: 1, type: "application/octet-stream" })
    fs.writeFileSync(index, JSON.stringify(rows))
    const renamed = async (value) => (await PATCH(new Request(url, {
      method: "PATCH", headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ action: "rename", ids: ["old-exe"], value }),
    }))).status
    assert.deepEqual([await renamed("setup-old.exe"), await renamed("setup.png")], [200, 415])
  } finally {
    fs.rmSync(".library/rules.json", { force: true })
  }

  // Disk reserve holds while streaming even without a Content-Length header
  const realStatfs = fs.promises.statfs
  let chunks = 0
  let leftBytes = 550 * 1048576
  fs.promises.statfs = async (at) => ({ ...(await realStatfs(at)), bsize: 1024, bavail: Math.floor(leftBytes / 1024) })
  try {
    const stream = new ReadableStream({
      pull(c) {
        if (++chunks > 3) return c.close()
        if (chunks === 2) leftBytes = 400 * 1048576
        c.enqueue(new Uint8Array(1048576).fill(65))
      },
    })
    const res = await POST(new Request(url + "?name=stream.bin", {
      method: "POST", headers, body: stream, duplex: "half",
    }))
    assert.equal(res.status, 413)
    assert.equal(await res.text(), "disk-full")
    assert.ok(!fs.readdirSync(".library").some((n) => n.endsWith(".part")))
  } finally {
    fs.promises.statfs = realStatfs
  }

  // Malformed x-host-lock and non-string PATCH values return 400 instead of throwing
  assert.equal((await POST(new Request(url + "?name=badlock.txt", {
    method: "POST", headers: { ...headers, "x-host-lock": "%ZZ" }, body: "x",
  }))).status, 400)
  for (const [action, value] of [["rename", 123], ["folder", {}]]) {
    assert.equal((await PATCH(new Request(url, {
      method: "PATCH",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ action, ids: [action === "folder" ? "root" : id], value }),
    }))).status, 400)
  }
  // Cyclic folder parents refuse cleanly instead of hanging
  const currentIndex = JSON.parse(fs.readFileSync(index, "utf8"))
  currentIndex.push(
    { id: "cyc-a", name: "A", type: "folder", parent: "cyc-b", size: 0, time: 1 },
    { id: "cyc-b", name: "B", type: "folder", parent: "cyc-a", size: 0, time: 1 },
  )
  fs.writeFileSync(index, JSON.stringify(currentIndex))
  assert.equal((await PATCH(new Request(url, {
    method: "PATCH",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ action: "move", ids: [id], value: "cyc-a" }),
  }))).status, 400)
  assert.equal((await PATCH(new Request(url, {
    method: "PATCH",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ action: "folder", ids: ["cyc-a"], value: "Child" }),
  }))).status, 400)
} finally {
  process.chdir(root)
  fs.rmSync(tmp, { recursive: true, force: true })
}

