const share = document.getElementById("share")
if (share && (navigator.share || navigator.clipboard)) {
  share.hidden = false
  const label = navigator.share ? "Share" : "Copy link"
  share.textContent = label
  share.onclick = async () => {
    const url = location.origin + location.pathname
    if (navigator.share) {
      try {
        await navigator.share({ title: document.querySelector("h1").textContent, url })
        return
      } catch (error) {
        if (error.name === "AbortError") return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      share.textContent = "Copied"
    } catch {
      share.textContent = "Copy failed"
    }
    setTimeout(() => { share.textContent = label }, 1800)
  }
}
for (const image of document.querySelectorAll(".thumb img")) {
  function fallback() {
    image.replaceWith("Preview unavailable")
  }
  image.addEventListener("error", fallback, { once: true })
  if (image.complete && !image.naturalWidth) fallback()
}
const report = document.querySelector(".report form")
if (report) report.onsubmit = async (event) => {
  event.preventDefault()
  const status = report.querySelector("[role=status]")
  const button = report.querySelector("button")
  button.disabled = true
  try {
    const r = await fetch("/api/report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: report.dataset.token, ...Object.fromEntries(new FormData(report)) }),
    })
    if (r.ok) return report.replaceChildren("Thank you. An administrator will look at it.")
    status.textContent = r.status === 429 ? "Too many reports. Try again later." : "Could not send the report."
  } catch {
    status.textContent = "Could not send the report."
  }
  button.disabled = false
}
