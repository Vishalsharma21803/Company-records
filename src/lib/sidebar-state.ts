export const SIDEBAR_STORAGE_KEY = "workspace_sidebar";
export const SIDEBAR_DEFAULT_WIDTH = 236; // fits "Company Records" without cutting it off
export const SIDEBAR_MIN_WIDTH = 160;
export const SIDEBAR_MAX_WIDTH = 360;
export const SIDEBAR_COLLAPSED_WIDTH = 64; // 4rem icon rail
export const SIDEBAR_COLLAPSE_THRESHOLD = 112;
export const SIDEBAR_EXPAND_THRESHOLD = 120;
export const SIDEBAR_MIN_MAIN_WIDTH = 720;
export const SIDEBAR_DESKTOP_BREAKPOINT = 1024;

export interface SidebarState {
  width: number;
  collapsed: boolean;
}

export const DEFAULT_SIDEBAR_STATE: SidebarState = {
  width: SIDEBAR_DEFAULT_WIDTH,
  collapsed: false,
};

/** Maximum expanded sidebar width that still leaves comfortable room for the main workspace. */
export function getMaxSidebarWidth(viewportWidth?: number): number {
  if (typeof viewportWidth === "number" && Number.isFinite(viewportWidth) && viewportWidth >= SIDEBAR_DESKTOP_BREAKPOINT) {
    return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.floor(viewportWidth - SIDEBAR_MIN_MAIN_WIDTH)));
  }
  return SIDEBAR_MAX_WIDTH;
}

export function clampSidebarWidth(width: number, viewportWidth?: number): number {
  if (typeof width !== "number" || !Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.min(getMaxSidebarWidth(viewportWidth), Math.max(SIDEBAR_MIN_WIDTH, width)));
}

export function effectiveSidebarWidth(state: SidebarState, viewportWidth?: number): number {
  return state.collapsed ? SIDEBAR_COLLAPSED_WIDTH : clampSidebarWidth(state.width, viewportWidth);
}

export function parseSidebarState(raw: string | null): SidebarState {
  if (!raw) return { ...DEFAULT_SIDEBAR_STATE };
  try {
    const parsed = JSON.parse(raw) as Partial<SidebarState> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SIDEBAR_STATE };
    const width = typeof parsed.width === "number" && Number.isFinite(parsed.width)
      ? clampSidebarWidth(parsed.width)
      : SIDEBAR_DEFAULT_WIDTH;
    const collapsed = parsed.collapsed === true;
    return { width, collapsed };
  } catch {
    return { ...DEFAULT_SIDEBAR_STATE };
  }
}

export function readSidebarState(): SidebarState {
  try {
    return parseSidebarState(window.localStorage.getItem(SIDEBAR_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_SIDEBAR_STATE };
  }
}

export function writeSidebarState(state: SidebarState): void {
  try {
    const clean: SidebarState = {
      width: clampSidebarWidth(state.width),
      collapsed: state.collapsed === true,
    };
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Restricted storage (private mode / SecurityError): keep in-memory state only.
  }
}

export function applySidebarDom(state: SidebarState, viewportWidth?: number): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.setProperty("--sidebar-width", `${effectiveSidebarWidth(state, viewportWidth)}px`);
  if (state.collapsed) {
    root.dataset.sidebarCollapsed = "true";
  } else {
    delete root.dataset.sidebarCollapsed;
  }
}

// Inline pre-paint script for RootLayout <head>: applies saved sidebar width & collapsed state before first paint (zero CLS / flicker).
export const SIDEBAR_BOOT = `try{var r=JSON.parse(localStorage.getItem("${SIDEBAR_STORAGE_KEY}")||"{}"),c=r&&r.collapsed===true,w=typeof(r&&r.width)==="number"&&Number.isFinite(r.width)?r.width:${SIDEBAR_DEFAULT_WIDTH};var vw=window.innerWidth||1440,mx=vw>=${SIDEBAR_DESKTOP_BREAKPOINT}?Math.max(${SIDEBAR_MIN_WIDTH},Math.min(${SIDEBAR_MAX_WIDTH},Math.floor(vw-${SIDEBAR_MIN_MAIN_WIDTH}))):${SIDEBAR_MAX_WIDTH};w=Math.round(Math.min(mx,Math.max(${SIDEBAR_MIN_WIDTH},w)));document.documentElement.style.setProperty("--sidebar-width",(c?${SIDEBAR_COLLAPSED_WIDTH}:w)+"px");if(c)document.documentElement.dataset.sidebarCollapsed="true"}catch(e){}`;
