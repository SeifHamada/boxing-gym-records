// Today's check-ins: everyone who has checked in today, newest first, with a refresh button.

import { announce, announceError } from "./announcer.js";
import { api, getSession } from "./api.js";
import "./auth.js";
import { formatDate, formatLongToday, formatTime, MEMBERSHIP_LABELS, setBusy, TRAINING_LABELS } from "./ui.js";

// High enough to show a whole day at a busy gym in one list.
const MAX_CHECKINS = 500;

const elements = {
  count: document.getElementById("today-count"),
  loading: document.getElementById("today-loading"),
  region: document.getElementById("today-region"),
  body: document.getElementById("today-body"),
  empty: document.getElementById("today-empty"),
  refresh: document.getElementById("refresh-list"),
};

function cell(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) {
    element.className = className;
  }
  return element;
}

function checkinRow(checkin) {
  const row = document.createElement("tr");
  const name = cell("th", checkin.full_name);
  name.scope = "row";
  row.append(
    cell("td", formatTime(checkin.checked_in_at), "numeric"),
    name,
    cell("td", checkin.phone, "numeric"),
    cell("td", TRAINING_LABELS[checkin.class_type]),
    cell("td", MEMBERSHIP_LABELS[checkin.membership_type]),
    cell("td", formatDate(checkin.expiry_date), "numeric"),
  );
  return row;
}

async function loadToday({ announceResult }) {
  elements.loading.hidden = false;
  elements.region.setAttribute("aria-busy", "true");
  try {
    const checkins = await api.get(`/api/checkins?today=true&limit=${MAX_CHECKINS}`);
    elements.body.replaceChildren(...checkins.map(checkinRow));
    elements.region.hidden = checkins.length === 0;
    elements.empty.hidden = checkins.length > 0;

    const text = checkins.length === 1 ? "1 check-in today" : `${checkins.length} check-ins today`;
    elements.count.textContent = text;
    if (announceResult) {
      announce(`List updated: ${text}`);
    }
  } catch (error) {
    elements.count.textContent = "Today's check-ins could not be loaded.";
    announceError(error.message);
  } finally {
    elements.loading.hidden = true;
    elements.region.setAttribute("aria-busy", "false");
  }
}

if (getSession()) {
  document.getElementById("today-date").textContent = `Everyone who has checked in on ${formatLongToday()}, newest first.`;
  elements.refresh.addEventListener("click", async () => {
    const restore = setBusy(elements.refresh, "Refreshing…");
    await loadToday({ announceResult: true });
    restore();
    elements.refresh.focus();
  });
  loadToday({ announceResult: false });
}
