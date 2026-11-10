// Single shared screen-reader announcer. Every page has exactly two visually hidden live
// regions: a polite one (role="status") for confirmations and counts, and an assertive one
// (role="alert") for errors. All announcements go through here so they are never scattered.

const CLEAR_DELAY_MS = 50;

function announceTo(regionId, message) {
  const region = document.getElementById(regionId);
  if (!region) {
    return;
  }
  // Clear first, then set after a tick, so repeating the same text is still announced.
  region.textContent = "";
  window.setTimeout(() => {
    region.textContent = message;
  }, CLEAR_DELAY_MS);
}

export function announce(message) {
  announceTo("announcer-polite", message);
}

export function announceError(message) {
  announceTo("announcer-assertive", message);
}
