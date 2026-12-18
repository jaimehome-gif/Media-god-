import {
  isAndroidMobileRuntime,
  isFireTvRuntime,
} from "@/components/mg/runtimePlatform";
import { shouldIgnoreStableTvMove } from "@/components/mg/fireTvRepeatLimiter";

const DIRECTION_KEYS = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

const keyDirection = (event) => {
  const key = String(event?.key || event?.code || "");
  const code = Number(event?.keyCode || event?.which || 0);

  if (DIRECTION_KEYS[key]) {
    return DIRECTION_KEYS[key];
  }

  if (code === 19 || code === 38) return "up";
  if (code === 20 || code === 40) return "down";
  if (code === 21 || code === 37) return "left";
  if (code === 22 || code === 39) return "right";

  return null;
};

const isFireTv = () =>
  !isAndroidMobileRuntime() && isFireTvRuntime();

const visible = (element, sharedStyles = null) => {
  if (!(element instanceof HTMLElement)) {
    return false;
  }

  if (
    element.hidden ||
    element.hasAttribute("disabled") ||
    element.getAttribute("aria-disabled") === "true" ||
    element.getAttribute("aria-hidden") === "true"
  ) {
    return false;
  }

  const rect = element.getBoundingClientRect();

  if (rect.width < 2 || rect.height < 2) {
    return false;
  }

  let node = element;

  while (node instanceof HTMLElement) {
    if (
      node.hidden ||
      node.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }

    // D-pad navigation examines many sibling posters. Share expensive
    // computed-style reads for their common ancestors only within this
    // synchronous pass; never keep stale visibility across key presses.
    let style = sharedStyles?.get(node);
    if (!style) {
      style = window.getComputedStyle(node);
      sharedStyles?.set(node, style);
    }

    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity || 1) <= 0.03
    ) {
      return false;
    }

    node = node.parentElement;
  }

  return (sharedStyles?.get(element) || window.getComputedStyle(element)).pointerEvents !== "none";
};

// A fresh per-scan cache preserves immediate changes to disabled controls,
// overlays and focused cards while avoiding repeated ancestor style queries.
const filterVisible = (elements) => {
  const sharedStyles = new WeakMap();
  return Array.from(elements || []).filter(element => visible(element, sharedStyles));
};

const mediaGodAppReady = () =>
  document.querySelector("#root main") instanceof HTMLElement;

const MAIN_FOCUSABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[role="button"]:not([aria-disabled="true"])',
  '[role="menuitem"]:not([aria-disabled="true"])',
  '[role="option"]:not([aria-disabled="true"])',
  '[role="tab"]:not([aria-disabled="true"])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const firstMainFocusable = () => {
  const main = document.querySelector("#root main");

  if (!(main instanceof HTMLElement)) {
    return null;
  }

  return (
    Array.from(main.querySelectorAll(MAIN_FOCUSABLE)).find(item => visible(item)) ||
    null
  );
};

const overlayOpen = () =>
  Array.from(
    document.querySelectorAll(
      '[role="dialog"], [aria-modal="true"], .fixed.inset-0'
    )
  ).some(element => visible(element));

const focusNow = (element) => {
  if (!(element instanceof HTMLElement) || !visible(element)) {
    return false;
  }

  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }

  try {
    element.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "auto",
    });
  } catch {
    element.scrollIntoView();
  }

  return true;
};

const cardFor = (element) =>
  element instanceof HTMLElement
    ? element.closest(".mg-fire-tv-card, .mg-fire-tv-resume-card")
    : null;

const rowFor = (element) =>
  element instanceof HTMLElement
    ? element.closest('[data-mg-tv-row="true"]')
    : null;

const cardTarget = (card) => {
  if (!(card instanceof HTMLElement)) {
    return null;
  }

  const primary =
    card.matches('[data-mg-card-primary="true"]') && visible(card)
      ? card
      : Array.from(
          card.querySelectorAll('[data-mg-card-primary="true"]')
        ).find(element => visible(element));

  if (primary) {
    return primary;
  }

  if (card.matches('[role="button"]') && visible(card)) {
    return card;
  }

  return (
    Array.from(
      card.querySelectorAll(
        'button[aria-label^="Play "], button[aria-label^="Resume "], [role="button"]'
      )
    ).find(element => visible(element)) || null
  );
};

const cardsInRow = (row) =>
  filterVisible(
    row?.querySelectorAll?.(
      ".mg-fire-tv-card, .mg-fire-tv-resume-card"
    ) || []
  );

const rows = () =>
  filterVisible(
    document.querySelectorAll('[data-mg-tv-row="true"]')
  )
    // Read each row's geometry once instead of on every sort comparison.
    .map(row => ({ row, top: row.getBoundingClientRect().top }))
    .sort((a, b) => a.top - b.top)
    .map(entry => entry.row);

const sidebarButtons = () =>
  filterVisible(
    document.querySelectorAll(
      ".mg-fire-tv-nav button:not([disabled])"
    )
  );

const activeSidebarButton = () => {
  const buttons = sidebarButtons();

  return (
    buttons.find((button) =>
      String(button.className || "").includes("text-mg-green")
    ) ||
    buttons.find((button) => button.getAttribute("title") === "Home") ||
    buttons[0] ||
    null
  );
};

const heroButtons = () =>
  filterVisible(
    document.querySelectorAll(
      '.mg-fire-tv-hero button:not([disabled])'
    )
  );

const heroTarget = () => heroButtons()[0] || null;

// Read each position once. Only inspect styles and buttons for the nearest
// candidate(s). The sorted list is local to this key press, so a late poster
// load or a disabled card takes effect on the very next move.
const nearestCardByX = (targetRow, x) => {
  const cards = Array.from(
    targetRow.querySelectorAll(".mg-fire-tv-card, .mg-fire-tv-resume-card"),
    (card, index) => {
      const rect = card.getBoundingClientRect();
      return { card, index, distance: Math.abs(rect.left + rect.width / 2 - x) };
    }
  ).sort((a, b) => a.distance - b.distance || a.index - b.index);

  for (const { card } of cards) {
    if (!visible(card)) continue;
    const target = cardTarget(card);
    if (target) return target;
  }
  return null;
};

// Home media cards have one snap wrapper. Continue Watching and episode
// cards are direct children. Inspect only adjacent slots, never a cached
// card list that can become stale when a row is refreshed.
const horizontalTarget = (card, row, direction) => {
  const selector = ".mg-fire-tv-card, .mg-fire-tv-resume-card";
  const slot = card.parentElement === row ? card : card.parentElement;
  if (slot?.parentElement === row && (slot === card || slot.classList.contains("snap-start"))) {
    const prop = direction === "left" ? "previousElementSibling" : "nextElementSibling";
    for (let item = slot[prop]; item; item = item[prop]) {
      const candidate = item.matches(selector) ? item : item.querySelector(selector);
      if (!visible(candidate)) continue;
      const target = cardTarget(candidate);
      if (target) return target;
    }
    return null;
  }

  // Keep the original document-order navigation for nested/custom rows.
  const cards = cardsInRow(row);
  const index = cards.indexOf(card);
  return index < 0 ? null : cardTarget(cards[index + (direction === "left" ? -1 : 1)]);
};

const firstUsefulCard = () => {
  const allRows = rows();
  const viewportHeight = window.innerHeight || 0;

  const row =
    allRows.find((item) => {
      const rect = item.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < viewportHeight;
    }) || allRows[0];

  if (!row) {
    return null;
  }

  const cards = row.querySelectorAll(".mg-fire-tv-card, .mg-fire-tv-resume-card");
  for (let index = 0; index < cards.length; index += 1) {
    if (!visible(cards[index])) continue;
    const target = cardTarget(cards[index]);
    if (target) return target;
  }
  return null;
};

const liveTvCardFor = (element) =>
  element instanceof HTMLElement
    ? element.closest('[data-mg-live-tv-channel="true"]')
    : null;

const liveTvCards = () =>
  Array.from(
    document.querySelectorAll('[data-mg-live-tv-channel="true"]')
  ).filter(element => visible(element));

const liveTvCardTarget = (card) => {
  if (!(card instanceof HTMLElement)) {
    return null;
  }

  return (
    Array.from(card.children).find(
      (item) =>
        item instanceof HTMLElement &&
        String(item.tagName || "").toLowerCase() === "button" &&
        visible(item)
    ) ||
    Array.from(card.querySelectorAll('button:not([disabled])')).find(element => visible(element)) ||
    null
  );
};

const firstLiveTvTarget = () =>
  liveTvCardTarget(liveTvCards()[0]);

const nearestExternalFocusable = (current, direction) => {
  const main = document.querySelector("#root main");

  if (!(main instanceof HTMLElement) || !(current instanceof HTMLElement)) {
    return null;
  }

  const currentRect = current.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;

  let best = null;
  let bestScore = Infinity;

  for (const candidate of Array.from(main.querySelectorAll(MAIN_FOCUSABLE))) {
    if (
      !(candidate instanceof HTMLElement) ||
      candidate === current ||
      !visible(candidate) ||
      liveTvCardFor(candidate)
    ) {
      continue;
    }

    const rect = candidate.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const dx = x - currentX;
    const dy = y - currentY;

    if (direction === "up" && dy >= -6) continue;
    if (direction === "down" && dy <= 6) continue;
    if (direction === "left" && dx >= -6) continue;
    if (direction === "right" && dx <= 6) continue;

    const primary =
      direction === "up" || direction === "down"
        ? Math.abs(dy)
        : Math.abs(dx);
    const cross =
      direction === "up" || direction === "down"
        ? Math.abs(dx)
        : Math.abs(dy);
    const score = primary + cross * 2.5;

    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
};

const moveLiveTvCard = (current, direction) => {
  const card = liveTvCardFor(current);

  if (!(card instanceof HTMLElement)) {
    return false;
  }

  const currentRect = card.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;

  let best = null;
  let bestScore = Infinity;

  for (const candidate of liveTvCards()) {
    if (candidate === card) {
      continue;
    }

    const rect = candidate.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const dx = x - currentX;
    const dy = y - currentY;

    if (direction === "left" && dx >= -6) continue;
    if (direction === "right" && dx <= 6) continue;
    if (direction === "up" && dy >= -6) continue;
    if (direction === "down" && dy <= 6) continue;

    const verticalOverlap =
      Math.min(currentRect.bottom, rect.bottom) -
        Math.max(currentRect.top, rect.top) >
      Math.min(currentRect.height, rect.height) * 0.35;
    const horizontalOverlap =
      Math.min(currentRect.right, rect.right) -
        Math.max(currentRect.left, rect.left) >
      Math.min(currentRect.width, rect.width) * 0.35;

    const primary =
      direction === "up" || direction === "down"
        ? Math.abs(dy)
        : Math.abs(dx);
    const cross =
      direction === "up" || direction === "down"
        ? Math.abs(dx)
        : Math.abs(dy);
    const aligned =
      direction === "up" || direction === "down"
        ? horizontalOverlap
        : verticalOverlap;
    const score = primary + cross * (aligned ? 0.18 : 3.2);

    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  if (best) {
    return focusNow(liveTvCardTarget(best));
  }

  if (direction === "left") {
    return focusNow(activeSidebarButton());
  }

  if (direction === "up" || direction === "down") {
    return focusNow(nearestExternalFocusable(current, direction)) || true;
  }

  return true;
};

const moveSidebar = (current, direction) => {
  const aside = current?.closest?.(".mg-fire-tv-nav");

  if (!aside) {
    return false;
  }

  const buttons = sidebarButtons();
  const index = buttons.indexOf(current);

  if (direction === "right") {
    return focusNow(
      heroTarget() ||
      firstUsefulCard() ||
      firstLiveTvTarget() ||
      firstMainFocusable()
    );
  }

  if (index < 0) {
    return false;
  }

  if (direction === "up") {
    if (index > 0) {
      return focusNow(buttons[index - 1]);
    }

    return true;
  }

  if (direction === "down") {
    if (index < buttons.length - 1) {
      return focusNow(buttons[index + 1]);
    }

    return true;
  }

  if (direction === "left") {
    return true;
  }

  return false;
};

const moveHero = (current, direction) => {
  const hero = current?.closest?.(".mg-fire-tv-hero");

  if (!hero) {
    return false;
  }

  const buttons = heroButtons();
  const index = buttons.indexOf(current);

  if (index < 0) {
    return false;
  }

  if (direction === "left") {
    if (index > 0) {
      return focusNow(buttons[index - 1]);
    }

    return focusNow(activeSidebarButton());
  }

  if (direction === "right") {
    if (index < buttons.length - 1) {
      return focusNow(buttons[index + 1]);
    }

    return true;
  }

  if (direction === "down") {
    return focusNow(firstUsefulCard());
  }

  if (direction === "up") {
    return true;
  }

  return false;
};

/*
 * Continue Watching has five real actions under each title. The generic
 * TV row navigator treated *every descendant* as the poster card and sent
 * D-pad presses to the next title/row before a button could receive focus.
 * Keep the card-to-card path when its poster has focus, but navigate the
 * 2-column action grid once the viewer presses Down.
 */
const moveContinueWatchingAction = (current, direction) => {
  const card = cardFor(current);
  if (!(card instanceof HTMLElement) || !card.classList.contains("mg-fire-tv-resume-card")) {
    return false;
  }

  const actionRoot = card.querySelector('[data-mg-continue-actions="true"]');
  if (!(actionRoot instanceof HTMLElement)) return false;

  const actionNames = ["resume", "sources", "reviews", "player-options", "download"];
  const actions = actionNames.map((name) =>
    actionRoot.querySelector(`[data-mg-continue-${name}="true"]`)
  );
  if (!actions.every(element => visible(element))) return false;

  if (current === card) {
    return direction === "down" ? focusNow(actions[0]) : false;
  }

  const index = actions.indexOf(current);
  if (index < 0) return false;

  // Sideways stays within this title. Down from the last action falls
  // through to moveCard so the viewer can continue down Home.
  let next = null;
  if (direction === "up") {
    next = index < 2 ? card : index < 4 ? actions[index - 2] : actions[2];
  } else if (direction === "down") {
    if (index === actions.length - 1) return false;
    next = index < 2 ? actions[index + 2] : actions[4];
  } else if (direction === "left") {
    next = index === 1 || index === 3 ? actions[index - 1] : current;
  } else if (direction === "right") {
    next = index === 0 || index === 2 ? actions[index + 1] : current;
  }

  if (next) {
    focusNow(next);
    return true;
  }
  return false;
};

const moveCard = (current, direction) => {
  const card = cardFor(current);
  const row = rowFor(current);

  if (!card || !row) {
    return false;
  }

  if (!visible(card)) return false;
  if (direction === "left" || direction === "right") {
    const next = horizontalTarget(card, row, direction);
    if (next) return focusNow(next);
    return direction === "left" ? focusNow(activeSidebarButton()) : true;
  }

  const allRows = rows();
  const rowIndex = allRows.indexOf(row);
  const rect = card.getBoundingClientRect();
  const x = rect.left + rect.width / 2;

  if (direction === "up") {
    for (let i = rowIndex - 1; i >= 0; i -= 1) {
      if (focusNow(nearestCardByX(allRows[i], x))) return true;
    }

    return focusNow(heroTarget() || activeSidebarButton());
  }

  if (direction === "down") {
    if (rowIndex < 0) return false;
    for (const nextRow of allRows.slice(rowIndex + 1)) {
      if (focusNow(nearestCardByX(nextRow, x))) return true;
    }

    return true;
  }

  return false;
};

const installViewportGuard = () => {
  let meta = document.querySelector('meta[name="viewport"]');

  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "viewport");
    document.head.appendChild(meta);
  }

  /*
   * Fire TV has one logical Android display space: 960 x 540dp. A generic
   * mobile WebView wrapper can otherwise report its raw desktop-like surface
   * and trigger 3xl/4xl web breakpoints. Pinning the TV viewport to Amazon's
   * logical coordinates makes the catalogue deterministic at 1080p, 720p and
   * 480p output while the platform handles physical-pixel scaling.
   */
  const desired =
    "width=960, height=540, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover";
  const mobileDesired =
    "width=device-width, initial-scale=1.0, viewport-fit=cover";
  let observer = null;

  const restore = () => {
    /*
     * Belt-and-braces escape hatch: if a phone wrapper identifies itself after
     * this guard was installed, immediately stop enforcing TV coordinates.
     */
    if (isAndroidMobileRuntime()) {
      if (meta.getAttribute("content") !== mobileDesired) {
        meta.setAttribute("content", mobileDesired);
      }
      observer?.disconnect();
      window.__MG_FIRE_TV_STABLE_MODE__ = false;
      return;
    }

    if (meta.getAttribute("content") !== desired) {
      meta.setAttribute("content", desired);
    }

    document.documentElement.style.removeProperty("--mg-tv-design-width");
    document.documentElement.style.removeProperty("--mg-tv-fit-scale");
  };

  restore();

  observer = new MutationObserver(restore);
  observer.observe(meta, {
    attributes: true,
    attributeFilter: ["content"],
  });

  window.setTimeout(restore, 80);
  window.setTimeout(restore, 220);
  window.setTimeout(restore, 500);
  window.setTimeout(restore, 1000);
};

export const installFireTvStableMode = () => {
  if (
    !isFireTv() ||
    typeof window === "undefined" ||
    typeof document === "undefined"
  ) {
    return;
  }

  if (window.__MG_FIRE_TV_STABLE_MODE__) {
    return;
  }

  window.__MG_FIRE_TV_STABLE_MODE__ = true;

  document.documentElement.classList.add("mg-fire-tv");
  document.body?.classList.add("mg-fire-tv");
  document.documentElement.classList.add("mg-fire-tv-stable");
  document.body?.classList.add("mg-fire-tv-stable");

  installViewportGuard();

  let lastMoveAt = 0;
  let lastDirection = null;

  window.addEventListener(
    "keydown",
    (event) => {
      const direction = keyDirection(event);

      if (!direction) {
        return;
      }

      /*
       * Never take over the Base44 login/auth page. The custom TV navigator
       * only becomes active after the real Media God sidebar is mounted.
       */
      if (!mediaGodAppReady()) {
        return;
      }

      /* Player, details, episode picker and popup navigation stay with the
       * existing FireTvRemote component, which understands those overlays. */
      if (overlayOpen()) {
        return;
      }

      const target =
        event.target instanceof HTMLElement
          ? event.target
          : null;
      const tag = String(target?.tagName || "").toLowerCase();
      const type =
        target instanceof HTMLInputElement
          ? String(target.type || "").toLowerCase()
          : "";

      /* Keep left/right native inside editable controls and sliders. */
      if (
        (tag === "input" && type !== "range") ||
        tag === "textarea" ||
        target?.isContentEditable
      ) {
        if (direction === "left" || direction === "right") {
          return;
        }
      }

      if (tag === "select" || (tag === "input" && type === "range")) {
        return;
      }

      const current = document.activeElement;

      const controlled =
        current instanceof HTMLElement &&
        (current.closest(".mg-fire-tv-nav") ||
          current.closest(".mg-fire-tv-hero") ||
          liveTvCardFor(current) ||
          cardFor(current));

      /*
       * On Settings/Addons/Downloads/etc. let the original remote navigator
       * handle focus. The stable controller only owns the TV surfaces where
       * deterministic row movement is useful.
       */
      if (!controlled) {
        if (
          !(current instanceof HTMLElement) ||
          current === document.body
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          focusNow(activeSidebarButton() || heroTarget() || firstUsefulCard());
        }

        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      const now = Date.now();

      /* Never discard a fresh remote press: fast separate taps were being
       * swallowed here after preventDefault, which felt like frozen menus.
       * Restrict the spacing limit to actual held-key repeats. Preserve the
       * older 115ms cadence for Live TV cards, whose navigation is unchanged.
       */
      const liveCard = Boolean(liveTvCardFor(current));
      if ((liveCard || lastDirection === direction) &&
          shouldIgnoreStableTvMove(event, now, lastMoveAt, liveCard)) {
        return;
      }

      lastMoveAt = now;
      lastDirection = direction;

      if (moveSidebar(current, direction)) {
        return;
      }

      if (moveHero(current, direction)) {
        return;
      }

      if (moveLiveTvCard(current, direction)) {
        return;
      }

      if (moveContinueWatchingAction(current, direction)) {
        return;
      }

      moveCard(current, direction);
    },
    true
  );
};
