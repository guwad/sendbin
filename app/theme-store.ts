import fs from "node:fs";
import path from "node:path";
import { instanceDir, settingsDir } from "./space.ts";
import { isTheme, STANDARD, type Theme } from "./theme.ts";

function read(dir: string): Theme | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, "theme.json"), "utf8"));
    return isTheme(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
function write(dir: string, { accent, background }: Theme) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "theme.json");
  fs.writeFileSync(file + ".tmp", JSON.stringify({ accent, background }));
  fs.renameSync(file + ".tmp", file);
}
/** The colors of pages that belong to nobody, such as signing in. */
export const sharedTheme = () => read(instanceDir()) ?? STANDARD;
/** The colors of the current library's owner, also used on their shared pages. */
export const ownTheme = () => read(settingsDir()) ?? sharedTheme();
/** Whether somebody picked colors, or still follows the ones for everybody. */
export const pickedTheme = () => !!read(settingsDir());
export function saveTheme(theme: Theme) {
  const shared = sharedTheme();
  // Without a database there is one library, and its colors are the shared ones.
  if (settingsDir() !== instanceDir() && theme.accent === shared.accent && theme.background === shared.background) fs.rmSync(path.join(settingsDir(), "theme.json"), { force: true });
  else write(settingsDir(), theme);
}
export const saveSharedTheme = (theme: Theme) => write(instanceDir(), theme);
