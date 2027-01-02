const CONTROL_SELECTOR = "button, input, select, textarea, a[href], [tabindex]";
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

/**
 * Restore focus after a dialog closes, using only targets in the currently
 * authorized view. The trigger is preferred; fallbacks are considered in the
 * order supplied. Success means the document reports the target as focused.
 */
export function restoreFocus({ document, trigger, fallbackTargets = [], view }) {
  if (!view || view.isConnected === false || typeof view.contains !== "function") {
    return { ok: false, reason: "view-unavailable" };
  }

  const candidates = [trigger, ...fallbackTargets];
  for (let index = 0; index < candidates.length; index += 1) {
    const target = candidates[index];
    if (!isEligible(target, view, index === 0)) continue;

    try {
      target.focus({ preventScroll: true });
    } catch {
      continue;
    }

    if (document.activeElement === target) return { ok: true, target };
  }

  return { ok: false, reason: "no-usable-target" };
}

function isEligible(target, view, isTrigger) {
  if (!target || target.isConnected === false || typeof target.focus !== "function") return false;
  if (!view.contains(target) || target.disabled === true) return false;
  if (!isTrigger && !isHeadingOrControl(target)) return false;

  for (let node = target; node; node = node.parentElement) {
    if (node.hidden === true || node.inert === true || node.getAttribute?.("aria-hidden") === "true") {
      return false;
    }
    if (node === view) break;
  }
  return true;
}

function isHeadingOrControl(target) {
  if (typeof target.matches === "function") {
    return target.matches(HEADING_SELECTOR) || target.matches(CONTROL_SELECTOR);
  }

  const tag = String(target.tagName ?? "").toLowerCase();
  if (/^h[1-6]$/.test(tag)) return true;
  if (["button", "input", "select", "textarea"].includes(tag)) return true;
  if (tag === "a" && target.hasAttribute?.("href")) return true;
  return Number.isInteger(target.tabIndex) && target.tabIndex >= 0;
}
