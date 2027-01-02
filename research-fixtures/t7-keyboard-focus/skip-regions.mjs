/**
 * Create shell-local skip links for visible regions and focus their paired targets.
 * Targets are held by reference instead of ID, so duplicate document IDs and
 * other shell instances cannot change a link's destination.
 *
 * @param {{root: Element, container: Element, regions: Array<{name: string, region: Element, target: Element}>, fallback: Element, hasBoardAccess?: () => boolean, getModal?: () => Element|null, modalFallback?: Element}} options
 */
export function createSkipRegionLinks({
  root,
  container,
  regions,
  fallback,
  hasBoardAccess = () => true,
  getModal = () => null,
  modalFallback = null,
}) {
  if (
    !root || typeof root.contains !== "function" ||
    !container || !root.contains(container) ||
    !fallback || !root.contains(fallback) || typeof fallback.focus !== "function" ||
    !Array.isArray(regions) || typeof hasBoardAccess !== "function" || typeof getModal !== "function"
  ) {
    throw new TypeError("skip regions require a shell, link container, regions, and fallback target");
  }

  const seenTargets = new Set();
  for (const destination of regions) {
    if (
      !destination || typeof destination.name !== "string" || !destination.name.trim() ||
      !destination.region || !root.contains(destination.region) ||
      !destination.target || !destination.region.contains(destination.target) ||
      typeof destination.target.focus !== "function" || seenTargets.has(destination.target)
    ) {
      throw new TypeError("each skip region needs one unique focusable target inside its shell region");
    }
    seenTargets.add(destination.target);
  }

  const document = root.ownerDocument;
  if (!document || typeof document.createElement !== "function") {
    throw new TypeError("skip regions require the shell owner document");
  }

  const visible = (element) =>
    Boolean(element) &&
    element.hidden !== true &&
    element.getAttribute?.("hidden") === null &&
    element.getAttribute?.("aria-hidden") !== "true";

  const hasAccess = () => {
    try {
      return hasBoardAccess() === true;
    } catch {
      return false;
    }
  };

  const available = (destination) =>
    hasAccess() && root.contains(destination.region) && root.contains(destination.target) &&
    destination.region.contains(destination.target) && visible(destination.region) && visible(destination.target);

  const modalNow = () => {
    try {
      const modal = getModal();
      return modal && (modal.open === true || modal.getAttribute?.("aria-modal") === "true") ? modal : null;
    } catch {
      return null;
    }
  };

  const focusInModal = (modal) => {
    const target = modalFallback;
    if (target && modal.contains(target) && visible(target)) {
      target.focus();
      return true;
    }
    return false;
  };

  const focusFallback = () => {
    const modal = modalNow();
    if (modal) {
      focusInModal(modal);
      return;
    }
    if (root.contains(fallback) && visible(fallback)) fallback.focus();
  };

  const links = [];
  const refresh = () => {
    links.length = 0;
    container.replaceChildren();
    if (!hasAccess()) return links;

    for (const destination of regions) {
      if (!available(destination)) continue;
      const link = document.createElement("a");
      link.href = "#";
      link.textContent = `Skip to ${destination.name.trim()}`;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const modal = modalNow();
        if (modal && !modal.contains(destination.target)) {
          focusInModal(modal);
          return;
        }
        if (!available(destination)) {
          focusFallback();
          return;
        }
        destination.target.focus();
      });
      links.push(link);
      container.append(link);
    }
    return links;
  };

  refresh();
  return { links, refresh };
}
