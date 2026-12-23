export function deviceName(agent = "") {
  const browser = /Edg/.test(agent) ? "Edge" : /Firefox|FxiOS/.test(agent) ? "Firefox"
    : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "Browser";
  const os = agent.match(/Android|iPhone|iPad|Windows|Macintosh|Linux/)?.[0];
  return os ? browser + " on " + os : browser;
}
