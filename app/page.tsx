import { allowedLinkDomains } from "../service/domains";
import { policy } from "./api/library/storage";
import { withUser } from "./space";
import { preferences, picture } from "./preferences";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { preload } from "react-dom";
import { countWaiting } from "../db/register";
import { countReports } from "../db/reports";
import { limitsFor } from "../db/limits";
import { identity, providers } from "../db/runtime";
import Library from "./library";
import { SOURCE } from "./brand";
import { themeCss } from "./theme";
import { ownTheme } from "./theme-store";
export default async function Home() {
  const profile = await identity(await headers());
  if (!profile) redirect("/login");
  // The list starts loading with the page, not after its scripts.
  preload("/api/library", { as: "fetch", crossOrigin: "anonymous" });
  const { raw, image, theme } = withUser(profile.id, () => ({
    theme: ownTheme(),
    raw: preferences().enabled === false,
    image: picture(),
  }));
  const limits = profile.demo ? { bytes: 0, files: 0 } : await limitsFor(profile.id);
  return (<>
    <style dangerouslySetInnerHTML={{ __html: themeCss(theme) }} />
    <Library
      theme={theme}
      limits={limits}
      domains={allowedLinkDomains()}
      chunk={policy().chunk}
      raw={raw}
      profile={{ ...profile, source: process.env.HOST_SOURCE_URL || SOURCE, picture: image, reports: profile.admin && !profile.demo ? await countReports() : 0, waiting: profile.admin && !profile.demo ? await countWaiting() : 0 }}
      providers={Object.keys(providers())}
    />
  </>);
}
