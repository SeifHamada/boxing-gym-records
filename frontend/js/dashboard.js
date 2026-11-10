// Dashboard: greeting, summary figures and the recent check-ins list.

import { announceError } from "./announcer.js";
import { api, getSession } from "./api.js";
import "./auth.js";
import { formatDate, formatLongToday, formatTime, TRAINING_LABELS } from "./ui.js";

const RECENT_LIMIT = 8;

function messageRow(text) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 4;
  cell.textContent = text;
  row.append(cell);
  return row;
}

async function loadSummary() {
  const loading = document.getElementById("summary-loading");
  const list = document.getElementById("summary-list");
  try {
    const summary = await api.get("/api/summary");
    list.querySelectorAll("[data-stat]").forEach((value) => {
      value.textContent = summary[value.dataset.stat];
    });
    list.hidden = false;
    loading.hidden = true;
  } catch (error) {
    loading.textContent = "The figures could not be loaded. Refresh the page to try again.";
    announceError(error.message);
  }
}

async function loadRecentCheckins() {
  const body = document.getElementById("recent-body");
  try {
    const checkins = await api.get(`/api/checkins?limit=${RECENT_LIMIT}`);
    if (!checkins.length) {
      body.replaceChildren(messageRow("No check-ins yet."));
      return;
    }
    body.replaceChildren(
      ...checkins.map((checkin) => {
        const row = document.createElement("tr");
        const time = document.createElement("td");
        time.className = "numeric";
        time.textContent = formatTime(checkin.checked_in_at);
        const name = document.createElement("th");
        name.scope = "row";
        name.textContent = checkin.full_name;
        const training = document.createElement("td");
        training.textContent = TRAINING_LABELS[checkin.class_type];
        const expiry = document.createElement("td");
        expiry.className = "numeric";
        expiry.textContent = formatDate(checkin.expiry_date);
        row.append(time, name, training, expiry);
        return row;
      }),
    );
  } catch (error) {
    body.replaceChildren(messageRow("Recent check-ins could not be loaded. Refresh the page to try again."));
    announceError(error.message);
  }
}

const session = getSession();
if (session) {
  document.getElementById("dashboard-intro").textContent =
    `Signed in as ${session.display_name}. ${formatLongToday()}.`;
  loadSummary();
  loadRecentCheckins();
}
