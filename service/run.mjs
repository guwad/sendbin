import { spawn } from "node:child_process";

// Runs the website and the storage service together. If either stops, both do, and Docker restarts them.
const children = [
  spawn(process.execPath, ["dist/storage.mjs"], { stdio: "inherit" }),
  spawn(process.execPath, ["--import", "./service/patient.mjs", "server.js"], { stdio: "inherit" }),
];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, 8000).unref();
}
for (const child of children) {
  child.on("error", (error) => {
    console.error("Host could not start:", error.message);
    stop(1);
  });
  child.on("exit", () => stop(1));
}
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => stop(0));
