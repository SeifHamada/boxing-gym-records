// Check-in: the fast, repeated front-desk task. Search as you type, check in with one
// click (or Enter when only one member matches), then focus goes back to the search box.

import { announce, announceError } from "./announcer.js";
import { api, getSession } from "./api.js";
import "./auth.js";
import { formatDate, formatTime, icon, MEMBERSHIP_LABELS, setBusy, statusBadge, TRAINING_LABELS } from "./ui.js";

const MIN_QUERY_LENGTH = 2;
const SEARCH_DELAY_MS = 250;
const MAX_RESULTS = 10;

const searchInput = document.getElementById("checkin-search");
const resultsList = document.getElementById("results");
const resultsHeading = document.getElementById("results-heading");
const resultsEmpty = document.getElementById("results-empty");
const resultsLoading = document.getElementById("results-loading");
const message = document.getElementById("checkin-message");

let currentResults = [];
let searchTimer = null;
let latestRequest = 0;

function statusText(member) {
  const ends = formatDate(member.expiry_date);
  if (member.status === "expired") {
    return `Expired on ${ends}. Renew before checking in.`;
  }
  return `${member.status === "expiring" ? "Expiring" : "Active"}: ends ${ends}`;
}

// Visible confirmation or error. Screen readers get the same text through the announcer.
function showMessage(type, text) {
  message.className = `message message--${type}`;
  message.replaceChildren(icon(type === "success" ? "active" : "error"), document.createTextNode(text));
  message.hidden = false;
}

function hiddenName(name) {
  const span = document.createElement("span");
  span.className = "visually-hidden";
  span.textContent = ` ${name}`;
  return span;
}

function resultCard(member) {
  const item = document.createElement("li");
  item.className = member.status === "expired" ? "result-card result-card--expired" : "result-card";

  const details = document.createElement("div");
  details.className = "result-card__details";
  const name = document.createElement("h3");
  name.textContent = member.full_name;
  const meta = document.createElement("p");
  meta.className = "result-card__meta";
  meta.textContent = `${member.phone} · ${MEMBERSHIP_LABELS[member.membership_type]} · ${TRAINING_LABELS[member.training]}`;
  const status = document.createElement("p");
  status.append(statusBadge(member.status, statusText(member)));
  details.append(name, meta, status);

  let action;
  if (member.status === "expired") {
    // Expired members are blocked; the renewal opens their record with today as the new start.
    action = document.createElement("a");
    action.className = "button button--outline-accent";
    action.href = `register-member.html?id=${member.id}&renew=1`;
    action.append("Renew membership", hiddenName(`for ${member.full_name}`));
  } else {
    action = document.createElement("button");
    action.type = "button";
    action.className = "button button--primary";
    action.append("Check in", hiddenName(member.full_name));
    action.addEventListener("click", () => checkIn(member, action));
  }

  item.append(details, action);
  return item;
}

function resetResults(text) {
  currentResults = [];
  resultsList.replaceChildren();
  resultsHeading.textContent = "Search results";
  resultsEmpty.textContent = text;
  resultsEmpty.hidden = false;
}

async function search() {
  const query = searchInput.value.trim();
  if (query.length < MIN_QUERY_LENGTH) {
    resetResults("Results appear here as you type.");
    return;
  }

  const requestId = ++latestRequest;
  resultsLoading.hidden = false;
  try {
    const params = new URLSearchParams({ search: query, page_size: MAX_RESULTS, sort: "full_name" });
    const data = await api.get(`/api/members?${params}`);
    // Ignore answers to older searches that arrive after a newer one.
    if (requestId !== latestRequest) {
      return;
    }
    currentResults = data.items;
    resultsList.replaceChildren(...data.items.map(resultCard));

    const count = data.total;
    const countText = count === 1 ? "1 member found" : `${count} members found`;
    const shownText = count > MAX_RESULTS ? `${countText}, showing the first ${MAX_RESULTS}` : countText;
    resultsHeading.textContent = count ? shownText : "No members found";
    resultsEmpty.textContent = `No member matches “${query}”. Check the spelling or try the phone number.`;
    resultsEmpty.hidden = count > 0;
    announce(count ? shownText : `No members found for ${query}`);
  } catch (error) {
    if (requestId === latestRequest) {
      resetResults("Search failed. Try again.");
      announceError(error.message);
    }
  } finally {
    if (requestId === latestRequest) {
      resultsLoading.hidden = true;
    }
  }
}

async function loadTodayCount() {
  try {
    const summary = await api.get("/api/summary");
    document.getElementById("checkins-today").textContent = `Check-ins today: ${summary.checkins_today}`;
  } catch {
    document.getElementById("checkins-today").textContent = "Check-ins today: unavailable";
  }
}

async function checkIn(member, button) {
  const restore = button ? setBusy(button, "Checking in…") : () => {};
  try {
    const checkin = await api.post("/api/checkins", { member_id: member.id });
    const text = `Checked in: ${checkin.full_name}, ${TRAINING_LABELS[checkin.class_type]}, ${formatTime(checkin.checked_in_at)}`;
    showMessage("success", text);
    announce(text);
    // Ready for the next person in the queue.
    searchInput.value = "";
    resetResults("Results appear here as you type.");
    searchInput.focus();
    loadTodayCount();
  } catch (error) {
    restore();
    showMessage("error", error.message);
    announceError(error.message);
  }
}

function onSearchInput() {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(search, SEARCH_DELAY_MS);
}

async function onSearchKeydown(event) {
  if (event.key !== "Enter") {
    return;
  }
  event.preventDefault();
  window.clearTimeout(searchTimer);
  await search();
  const checkable = currentResults.filter((member) => member.status !== "expired");
  if (currentResults.length === 1 && checkable.length === 1) {
    checkIn(checkable[0], resultsList.querySelector("button"));
  }
}

if (getSession()) {
  searchInput.addEventListener("input", onSearchInput);
  searchInput.addEventListener("keydown", onSearchKeydown);
  loadTodayCount();
  searchInput.focus();
}
