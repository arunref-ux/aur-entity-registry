/** Per-browser interface preferences. Holds no business data. */
const SIDEBAR_KEY = "aurumi-er:sidebar-collapsed";

export function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === "true";
  } catch {
    return false;
  }
}
export function saveSidebarCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, String(value));
  } catch {
    // The preference is optional; the sidebar still works for this visit.
  }
}
