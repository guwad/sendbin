import { defaults } from "../app/embed";
import { STANDARD } from "../app/theme";
import { state } from "./state";

// The parts of the server that shared pages use, answered from the visitor's own copy.
export const sharedTheme = () => state.theme ?? STANDARD;
export const ownTheme = () => state.own ?? sharedTheme();
export const iconAddress = () => (state.brand.logo ? "/brand-logo?v=" + state.brand.logo : "/icon.svg");
export const filesOrigin = () => null;
export const standardSite = () => state.brand.name || "Sendbin demo";
export const preferences = () => ({ ...defaults, ...state.embed, ...state.prefs, site: state.prefs.site || standardSite() });
