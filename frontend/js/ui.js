// Shared UI helpers: labels, date formatting, status badges, inline errors + error summary,
// busy buttons and the confirmation dialog. Used by every page so patterns stay consistent.

export const MEMBERSHIP_LABELS = {
  "1_month": "1 month",
  "3_months": "3 months",
  "6_months": "6 months",
  "12_months": "12 months",
};

export const MEMBERSHIP_MONTHS = { "1_month": 1, "3_months": 3, "6_months": 6, "12_months": 12 };

export const TRAINING_LABELS = { boxing: "Boxing", gym: "Gym", boxing_gym: "Boxing & Gym" };

const STATUS_LABELS = { active: "Active", expiring: "Expiring", expired: "Expired" };

// Icons are fixed markup (never user data), each with a different shape so status is not
// told apart by colour alone. aria-hidden because the text next to them carries the meaning.
const ICONS = {
  active:
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  expiring:
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2L22 20H2z" fill="currentColor"/><path d="M12 9v5M12 17h.01" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  expired:
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2" y="2" width="20" height="20" rx="3" fill="currentColor"/><path d="M8 8l8 8M16 8l-8 8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  error:
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2" y="2" width="20" height="20" rx="3" fill="currentColor"/><path d="M12 7v6M12 17h.01" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  warning:
    '<svg class="icon icon--large" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2L22 20H2z" fill="currentColor"/><path d="M12 9v5M12 17h.01" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  delete:
    '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  spinner:
    '<svg class="spinner" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3a9 9 0 1 0 9 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
};

export function icon(name) {
  const template = document.createElement("template");
  template.innerHTML = ICONS[name];
  return template.content.firstElementChild;
}

// ---------- Dates ----------

function toIsoDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function parseIsoDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) {
    return null;
  }
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  // Rejects impossible dates such as 31 February, which Date would roll over.
  return date.getMonth() === month - 1 ? date : null;
}

export function todayIso() {
  return toIsoDate(new Date());
}

// Same rule as the server: clamp to the last day of shorter months.
export function addMonths(iso, months) {
  const start = parseIsoDate(iso);
  if (!start) {
    return null;
  }
  const target = new Date(start.getFullYear(), start.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(start.getDate(), lastDay));
  return toIsoDate(target);
}

export function ageOn(birthIso, todayIsoValue) {
  const birth = parseIsoDate(birthIso);
  const today = parseIsoDate(todayIsoValue);
  if (!birth || !today) {
    return null;
  }
  let age = today.getFullYear() - birth.getFullYear();
  const beforeBirthday =
    today.getMonth() < birth.getMonth() ||
    (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate());
  if (beforeBirthday) {
    age -= 1;
  }
  return age;
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const longDateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export function formatDate(iso) {
  const date = parseIsoDate(iso);
  return date ? dateFormatter.format(date) : "";
}

export function formatLongToday() {
  return longDateFormatter.format(new Date());
}

export function formatTime(isoDateTime) {
  return (isoDateTime || "").slice(11, 16);
}

// ---------- Status ----------

export function statusBadge(status, text = STATUS_LABELS[status]) {
  const badge = document.createElement("span");
  badge.className = `status status--${status}`;
  badge.append(icon(status), document.createTextNode(text));
  return badge;
}

// ---------- Busy buttons ----------

// Disables a button while a request runs (prevents duplicate submits) and shows progress text.
export function setBusy(button, busyText) {
  const originalChildren = Array.from(button.childNodes);
  button.disabled = true;
  button.replaceChildren(icon("spinner"), document.createTextNode(busyText));
  return () => {
    button.disabled = false;
    button.replaceChildren(...originalChildren);
  };
}

// ---------- Errors: inline messages + error summary ----------

export function clearErrors(form, summary) {
  form.querySelectorAll(".field__error").forEach((error) => error.remove());
  form.querySelectorAll("[aria-invalid]").forEach((input) => {
    input.removeAttribute("aria-invalid");
    const original = input.dataset.describedby;
    if (original) {
      input.setAttribute("aria-describedby", original);
    } else {
      input.removeAttribute("aria-describedby");
    }
  });
  if (summary) {
    summary.hidden = true;
  }
}

function showFieldError(input, message) {
  const errorId = `${input.id}-error`;
  const error = document.createElement("p");
  error.className = "field__error";
  error.id = errorId;
  error.append(icon("error"), document.createTextNode(message));
  // Message goes above the input so it is read before the value and seen at 200% zoom.
  input.before(error);

  if (input.dataset.describedby === undefined) {
    input.dataset.describedby = input.getAttribute("aria-describedby") || "";
  }
  const describedBy = [input.dataset.describedby, errorId].filter(Boolean).join(" ");
  input.setAttribute("aria-describedby", describedBy);
  input.setAttribute("aria-invalid", "true");
}

// errors: [{ field: inputId | null, message }]. Shows inline messages and fills the summary,
// then moves focus to the summary so screen readers read it straight away.
export function showErrors(form, summary, errors) {
  clearErrors(form, summary);
  const list = summary.querySelector("ul");
  const title = summary.querySelector("[data-summary-title]");
  list.replaceChildren();

  errors.forEach(({ field, message }) => {
    const input = field ? form.querySelector(`#${CSS.escape(field)}`) : null;
    const item = document.createElement("li");
    if (input) {
      showFieldError(input, message);
      const link = document.createElement("a");
      link.href = `#${input.id}`;
      link.dataset.focusTarget = input.id;
      link.textContent = message;
      item.append(link);
    } else {
      item.textContent = message;
    }
    list.append(item);
  });

  title.textContent = errors.length === 1 ? "There is a problem" : `There are ${errors.length} problems`;
  summary.hidden = false;
  summary.focus();
}

// Summary links move focus into the field itself, not just scroll to it.
export function linkSummaryToFields(summary) {
  summary.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-focus-target]");
    if (!link) {
      return;
    }
    event.preventDefault();
    document.getElementById(link.dataset.focusTarget)?.focus();
  });
}

// ---------- Confirmation dialog ----------

// Opens the page's shared <dialog id="confirm-dialog"> and resolves true/false.
// showModal() makes the rest of the page inert while open; focus starts on Cancel (the safe
// choice) and returns to the element that opened it when the dialog closes.
export function confirmDialog({ title, message, confirmLabel, danger = false, warning = false }) {
  const dialog = document.getElementById("confirm-dialog");
  const titleElement = dialog.querySelector("#confirm-dialog-title");
  const confirmButton = dialog.querySelector("[data-dialog-confirm]");
  const cancelButton = dialog.querySelector("[data-dialog-cancel]");
  const opener = document.activeElement;

  titleElement.replaceChildren(document.createTextNode(title));
  if (warning) {
    titleElement.prepend(icon("warning"));
  }
  dialog.querySelector("#confirm-dialog-message").textContent = message;
  confirmButton.className = `button ${danger ? "button--danger" : "button--primary"}`;
  confirmButton.replaceChildren(document.createTextNode(confirmLabel));
  if (danger) {
    confirmButton.prepend(icon("delete"));
  }

  return new Promise((resolve) => {
    const finish = (confirmed) => {
      confirmButton.removeEventListener("click", onConfirm);
      cancelButton.removeEventListener("click", onCancel);
      dialog.removeEventListener("close", onClose);
      if (dialog.open) {
        dialog.close();
      }
      if (opener && opener.isConnected) {
        opener.focus();
      }
      resolve(confirmed);
    };
    const onConfirm = () => finish(true);
    const onCancel = () => finish(false);
    // Esc closes a native modal dialog; treat that as Cancel.
    const onClose = () => finish(false);

    confirmButton.addEventListener("click", onConfirm);
    cancelButton.addEventListener("click", onCancel);
    dialog.addEventListener("close", onClose);
    dialog.showModal();
    cancelButton.focus();
  });
}
