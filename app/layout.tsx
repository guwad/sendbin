import { themeCss } from "./theme"
import { sharedTheme } from "./theme-store"
import { GeistSans } from "geist/font/sans"
import "./style.css"
import { iconAddress, loadBrand } from "./brand-store"

// The name and colors can change at any time, so no page is prepared while building.
export const dynamic = "force-dynamic"
export function generateMetadata() {
  const { name, logo } = loadBrand()
  return { title: name + " · Library", icons: { icon: iconAddress(logo), apple: logo ? iconAddress(logo) : "/apple-icon.png" } }
}
export default function Layout({ children }: { children: React.ReactNode }) {
  // Kept on the page itself, so the browser shows the same name and logo as the server.
  const { name, message, logo } = loadBrand()
  return (
    <html lang="en" data-brand={name} data-message={message} data-logo={logo}>
      <head><style dangerouslySetInnerHTML={{ __html: themeCss(sharedTheme()) }} /></head>
      <body className={GeistSans.className}>{children}</body>
    </html>
  )
}
