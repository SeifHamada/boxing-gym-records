// Members list: search, status filter, sortable columns, pagination, renew and delete.

import { announce, announceError } from "./announcer.js";
import { api, getSession } from "./api.js";
import { isManager } from "./auth.js";
import {
  addMonths,
  confirmDialog,
  formatDate,
  icon,
  MEMBERSHIP_LABELS,
  MEMBERSHIP_MONTHS,
  statusBadge,
  todayIso,
  TRAINING_LABELS,
} from "./ui.js";

const PAGE_SIZE = 25;
const SEARCH_DELAY_MS = 300;
const SORT_LABELS = {
  full_name: "name",
  phone: "phone",
  membership_type: "membership length",
  status: "status",
  expiry_date: "expiry date",
};

const state = { search: "", status: "", sort: "full_name", order: "asc", page: 1, pages: 1 };

const elements = {
  search: document.getElementById("member-search"),
  status: document.getElementById("status-filter"),
  count: document.getElementById("result-count"),
  loading: document.getElementById("table-loading"),
  region: document.getElementById("table-region"),
  body: document.getElementById("members-body"),
  caption: document.getElementById("members-caption"),
  empty: document.getElementById("empty-state"),
  pagination: document.getElementById("pagination"),
  prev: document.getElementById("prev-page"),
  next: document.getElementById("next-page"),
  pageLabel: document.getElementById("page-label"),
  message: document.getElementById("page-message"),
};

let latestRequest = 0;
let searchTimer = null;

function showMessage(type, text) {
  elements.message.className = `message message--${type}`;
  elements.message.replaceChildren(icon(type === "success" ? "active" : "error"), document.createTextNode(text));
  elements.message.hidden = false;
}

function hiddenName(name) {
  const span = document.createElement("span");
  span.className = "visually-hidden";
  span.textContent = ` ${name}`;
  return span;
}

function cell(tag, text, className) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function actionButtons(member) {
  const actions = document.createElement("div");
  actions.className = "table__actions";

  if (isManager()) {
    const edit = document.createElement("a");
    edit.className = "button button--small";
    edit.href = `register-member.html?id=${member.id}`;
    edit.append("Edit", hiddenName(member.full_name));
    actions.append(edit);
  }

  const renew = document.createElement("button");
  renew.type = "button";
  renew.className = "button button--small button--outline-accent";
  renew.dataset.renewId = member.id;
  renew.append("Renew", hiddenName(member.full_name));
  renew.addEventListener("click", () => renewMember(member));
  actions.append(renew);

  if (isManager()) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button--small button--danger";
    remove.append("Delete", hiddenName(member.full_name));
    remove.addEventListener("click", () => deleteMember(member));
    actions.append(remove);
  }
  return actions;
}

function memberRow(member) {
  const row = document.createElement("tr");
  const name = cell("th", member.full_name);
  name.scope = "row";
  const status = cell("td");
  status.append(statusBadge(member.status));
  const actions = cell("td");
  actions.append(actionButtons(member));

  row.append(
    name,
    cell("td", member.phone, "numeric"),
    cell("td", MEMBERSHIP_LABELS[member.membership_type]),
    cell("td", TRAINING_LABELS[member.training]),
    status,
    cell("td", formatDate(member.expiry_date), "numeric"),
    actions,
  );
  return row;
}

function updateSortHeaders() {
  document.querySelectorAll("th[data-sort]").forEach((header) => {
    const isActive = header.dataset.sort === state.sort;
    const indicator = header.querySelector(".sort-button__icon");
    if (isActive) {
      header.setAttribute("aria-sort", state.order === "asc" ? "ascending" : "descending");
      indicator.textContent = state.order === "asc" ? "▲" : "▼";
    } else {
      header.removeAttribute("aria-sort");
      indicator.textContent = "";
    }
  });
  const direction = state.order === "asc" ? "ascending" : "descending";
  elements.caption.textContent = `Members, sorted by ${SORT_LABELS[state.sort]}, ${direction}`;
}

function countText(data) {
  if (data.total === 0) {
    return `Showing 0 of ${data.total_all} members`;
  }
  const first = (data.page - 1) * data.page_size + 1;
  const last = first + data.items.length - 1;
  const filtered = data.total !== data.total_all ? ` (${data.total_all} in total)` : "";
  return `Showing ${first}–${last} of ${data.total} members${filtered}`;
}

function setLoading(isLoading) {
  elements.loading.hidden = !isLoading;
  elements.region.setAttribute("aria-busy", String(isLoading));
}

// Loads the current page. focusTarget (optional) is a function returning the element to
// focus once the new rows are in, for when the previously focused control was replaced.
async function loadMembers(focusTarget) {
  const requestId = ++latestRequest;
  setLoading(true);
  const params = new URLSearchParams({
    search: state.search,
    status: state.status,
    sort: state.sort,
    order: state.order,
    page: state.page,
    page_size: PAGE_SIZE,
  });

  try {
    const data = await api.get(`/api/members?${params}`);
    if (requestId !== latestRequest) {
      return;
    }
    // A delete can empty the last page; step back to the new last page.
    if (data.items.length === 0 && data.total > 0 && state.page > 1) {
      state.page = data.pages;
      loadMembers(focusTarget);
      return;
    }
    state.pages = data.pages;
    elements.body.replaceChildren(...data.items.map(memberRow));

    const hasResults = data.total > 0;
    elements.region.hidden = !hasResults;
    elements.pagination.hidden = !hasResults;
    elements.empty.hidden = hasResults;

    const text = countText(data);
    elements.count.textContent = text;
    elements.pageLabel.textContent = `Page ${data.page} of ${data.pages}`;
    elements.prev.disabled = data.page <= 1;
    elements.next.disabled = data.page >= data.pages;
    updateSortHeaders();
    announce(hasResults ? `${text}, page ${data.page} of ${data.pages}` : "No members match your search");

    focusTarget?.()?.focus();
  } catch (error) {
    if (requestId === latestRequest) {
      elements.count.textContent = "Members could not be loaded.";
      showMessage("error", error.message);
      announceError(error.message);
    }
  } finally {
    if (requestId === latestRequest) {
      setLoading(false);
    }
  }
}

async function renewMember(member) {
  const months = MEMBERSHIP_MONTHS[member.membership_type];
  const newExpiry = formatDate(addMonths(todayIso(), months));
  const label = MEMBERSHIP_LABELS[member.membership_type];
  const confirmed = await confirmDialog({
    title: `Renew ${member.full_name}?`,
    message: `This renews the ${label} membership from today. The new expiry date will be ${newExpiry}.`,
    confirmLabel: "Renew membership",
  });
  if (!confirmed) {
    return;
  }
  try {
    const updated = await api.put(`/api/members/${member.id}`, { renew: true, membership_type: member.membership_type });
    const text = `Renewed: ${updated.full_name}, ${label}, now expires ${formatDate(updated.expiry_date)}`;
    showMessage("success", text);
    announce(text);
    loadMembers(() => document.querySelector(`[data-renew-id="${member.id}"]`) || elements.count);
  } catch (error) {
    showMessage("error", error.message);
    announceError(error.message);
  }
}

async function deleteMember(member) {
  const confirmed = await confirmDialog({
    title: `Delete ${member.full_name}?`,
    message: "This removes the member and their check-in history. It cannot be undone.",
    confirmLabel: "Delete member",
    danger: true,
  });
  if (!confirmed) {
    return;
  }
  try {
    await api.delete(`/api/members/${member.id}`);
    const text = `Deleted: ${member.full_name}`;
    showMessage("success", text);
    announce(text);
    // The row (and the button that had focus) is gone, so focus the result count instead.
    loadMembers(() => elements.count);
  } catch (error) {
    showMessage("error", error.message);
    announceError(error.message);
  }
}

function onSort(event) {
  const header = event.target.closest("th[data-sort]");
  if (!header) {
    return;
  }
  if (state.sort === header.dataset.sort) {
    state.order = state.order === "asc" ? "desc" : "asc";
  } else {
    state.sort = header.dataset.sort;
    state.order = "asc";
  }
  state.page = 1;
  loadMembers();
}

function changePage(step) {
  state.page = Math.min(Math.max(1, state.page + step), state.pages);
  // If the pressed button becomes disabled (first/last page), move focus to the other one.
  loadMembers(() => {
    const pressed = step < 0 ? elements.prev : elements.next;
    const other = step < 0 ? elements.next : elements.prev;
    return pressed.disabled ? other : null;
  });
}

function init() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get("status");
  if (status && elements.status.querySelector(`option[value="${CSS.escape(status)}"]`)) {
    state.status = status;
    elements.status.value = status;
  }

  document.getElementById("filters").addEventListener("submit", (event) => event.preventDefault());
  elements.search.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.search = elements.search.value.trim();
      state.page = 1;
      loadMembers();
    }, SEARCH_DELAY_MS);
  });
  elements.status.addEventListener("change", () => {
    state.status = elements.status.value;
    state.page = 1;
    loadMembers();
  });
  document.querySelector("thead").addEventListener("click", onSort);
  elements.prev.addEventListener("click", () => changePage(-1));
  elements.next.addEventListener("click", () => changePage(1));
  document.getElementById("clear-filters").addEventListener("click", () => {
    elements.search.value = "";
    elements.status.value = "";
    Object.assign(state, { search: "", status: "", page: 1 });
    loadMembers(() => elements.search);
  });

  loadMembers();
}

if (getSession()) {
  init();
}
