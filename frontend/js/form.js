// Register / edit / renew member form.
//   register-member.html               -> register a new member
//   register-member.html?id=5          -> edit the full record (manager only)
//   register-member.html?id=5&renew=1  -> renew the membership from today (any staff;
//                                         front desk always gets this mode for an existing member)

import { announce, announceError } from "./announcer.js";
import { ApiError, api, getSession } from "./api.js";
import { isManager } from "./auth.js";
import {
  addMonths,
  ageOn,
  clearErrors,
  confirmDialog,
  formatDate,
  icon,
  linkSummaryToFields,
  MEMBERSHIP_LABELS,
  MEMBERSHIP_MONTHS,
  parseIsoDate,
  setBusy,
  showErrors,
  todayIso,
} from "./ui.js";

const ADULT_AGE = 18;
const PHONE_PATTERN = /^\+?[0-9 ()-]+$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MIN_PHONE_DIGITS = 10;
const MAX_PHONE_DIGITS = 15;
const DEFAULTS = { membership_type: "6_months", training: "boxing_gym" };

const form = document.getElementById("member-form");
const summary = document.getElementById("error-summary");
const message = document.getElementById("form-message");
const saveButton = document.getElementById("save-button");
const guardianSection = document.getElementById("guardian-section");
const injurySection = document.getElementById("injury-section");
const expiryPreview = document.getElementById("expiry-preview");

const params = new URLSearchParams(window.location.search);
const memberId = params.get("id");
const mode = !memberId ? "create" : params.get("renew") === "1" || !isManager() ? "renew" : "edit";

let currentMember = null;

// ---------- Dynamic sections ----------

function isUnder18() {
  const age = ageOn(form.date_of_birth.value, todayIso());
  return age !== null && age >= 0 && age < ADULT_AGE;
}

// Guardian details sit straight after date of birth in the DOM; the change is also announced
// because nothing else tells a screen reader user that new fields appeared.
function updateGuardianSection({ announceChange }) {
  const show = isUnder18();
  if (show === !guardianSection.hidden) {
    return;
  }
  guardianSection.hidden = !show;
  if (announceChange) {
    announce(show
      ? "Guardian details section added below, because the member is under 18."
      : "Guardian details section removed.");
  }
}

function updateInjurySection() {
  injurySection.hidden = !form.has_injury.checked;
}

function updateExpiryPreview() {
  const months = MEMBERSHIP_MONTHS[form.membership_type.value];
  const expiry = addMonths(form.start_date.value, months);
  expiryPreview.textContent = expiry
    ? `Membership will expire on ${formatDate(expiry)}.`
    : "Enter a start date to see the expiry date.";
}

// ---------- Validation (mirrors the server rules) ----------

function phoneError(value, label) {
  if (!value) {
    return `Enter ${label}`;
  }
  const digits = value.replace(/\D/g, "").length;
  if (!PHONE_PATTERN.test(value) || digits < MIN_PHONE_DIGITS || digits > MAX_PHONE_DIGITS) {
    return `Enter ${label} like 010 0000 0123`;
  }
  return null;
}

function formValues() {
  const text = (name) => form[name].value.trim();
  return {
    full_name: text("full_name"),
    date_of_birth: text("date_of_birth"),
    phone: text("phone"),
    email: text("email"),
    membership_type: form.membership_type.value,
    training: form.training.value,
    start_date: text("start_date"),
    guardian_name: text("guardian_name"),
    guardian_phone: text("guardian_phone"),
    has_injury: form.has_injury.checked,
    injury_details: text("injury_details"),
  };
}

function validate(values) {
  const errors = [];
  const add = (field, text) => errors.push({ field, message: text });

  if (!values.full_name) {
    add("full_name", "Enter the member's full name");
  }

  const birth = parseIsoDate(values.date_of_birth);
  if (!values.date_of_birth) {
    add("date_of_birth", "Enter the date of birth");
  } else if (!birth) {
    add("date_of_birth", "Enter a real date of birth");
  } else if (values.date_of_birth >= todayIso()) {
    add("date_of_birth", "Date of birth must be in the past");
  }

  if (isUnder18()) {
    if (!values.guardian_name) {
      add("guardian_name", "Enter the guardian's full name");
    }
    const guardianPhone = phoneError(values.guardian_phone, "the guardian's phone number");
    if (guardianPhone) {
      add("guardian_phone", guardianPhone);
    }
  }

  const phone = phoneError(values.phone, "a phone number");
  if (phone) {
    add("phone", phone);
  }

  if (!values.email) {
    add("email", "Enter an email address");
  } else if (!EMAIL_PATTERN.test(values.email)) {
    add("email", "Enter an email address like name@example.com");
  }

  if (!values.start_date) {
    add("start_date", "Enter the start date");
  } else if (!parseIsoDate(values.start_date)) {
    add("start_date", "Enter a real start date");
  }

  if (values.has_injury && !values.injury_details) {
    add("injury_details", "Describe the injury");
  }
  return errors;
}

// ---------- Feedback ----------

function showMessage(type, text) {
  message.className = `message message--${type}`;
  message.replaceChildren(icon(type === "success" ? "active" : "error"), document.createTextNode(text));
  message.hidden = false;
}

function handleSaveError(error) {
  if (error instanceof ApiError && error.status === 422) {
    showErrors(form, summary, error.errors);
    return;
  }
  showMessage("error", error.message);
  announceError(error.message);
}

function resetForNextMember() {
  form.reset();
  clearErrors(form, summary);
  form.membership_type.value = DEFAULTS.membership_type;
  form.training.value = DEFAULTS.training;
  form.start_date.value = todayIso();
  updateGuardianSection({ announceChange: false });
  updateInjurySection();
  updateExpiryPreview();
}

// ---------- Saving ----------

// Duplicate check: the server answers ok: false with the existing member; staff choose to
// "Save anyway" or cancel and keep what they typed.
async function confirmDuplicate(duplicate) {
  const expiry = formatDate(duplicate.expiry_date);
  const label = MEMBERSHIP_LABELS[duplicate.membership_type];
  saveButton.focus();
  return confirmDialog({
    title: "This member may already exist",
    message: `${duplicate.full_name}, ${duplicate.phone}, is already registered (${label}, expires ${expiry}).`,
    confirmLabel: "Save anyway",
    warning: true,
  });
}

async function createMember(values) {
  let restore = setBusy(saveButton, "Saving…");
  announce("Saving member");
  try {
    let saved;
    try {
      saved = await api.post("/api/members", values);
    } catch (error) {
      if (!(error instanceof ApiError && error.body?.duplicate)) {
        throw error;
      }
      restore();
      if (!(await confirmDuplicate(error.body.duplicate))) {
        return;
      }
      restore = setBusy(saveButton, "Saving…");
      saved = await api.post("/api/members", { ...values, confirm_duplicate: true });
    }
    restore();
    const text = `Member saved: ${saved.full_name}`;
    resetForNextMember();
    showMessage("success", text);
    announce(text);
    // Ready for the next registration.
    form.full_name.focus();
  } catch (error) {
    restore();
    handleSaveError(error);
  }
}

async function updateMember(values) {
  const restore = setBusy(saveButton, "Saving…");
  announce("Saving changes");
  try {
    currentMember = await api.put(`/api/members/${memberId}`, values);
    restore();
    clearErrors(form, summary);
    const text = `Changes saved: ${currentMember.full_name}`;
    showMessage("success", text);
    announce(text);
  } catch (error) {
    restore();
    handleSaveError(error);
  }
}

async function renewMember() {
  const restore = setBusy(saveButton, "Renewing…");
  announce("Renewing membership");
  try {
    currentMember = await api.put(`/api/members/${memberId}`, {
      renew: true,
      membership_type: form.membership_type.value,
    });
    restore();
    const label = MEMBERSHIP_LABELS[currentMember.membership_type];
    const text = `Renewed: ${currentMember.full_name}, ${label}, now expires ${formatDate(currentMember.expiry_date)}`;
    showRenewSummary();
    showMessage("success", text);
    announce(text);
  } catch (error) {
    restore();
    handleSaveError(error);
  }
}

function onSubmit(event) {
  event.preventDefault();
  if (saveButton.disabled) {
    return;
  }
  message.hidden = true;

  if (mode === "renew") {
    renewMember();
    return;
  }
  const values = formValues();
  const errors = validate(values);
  if (errors.length) {
    showErrors(form, summary, errors);
    return;
  }
  clearErrors(form, summary);
  if (mode === "create") {
    createMember(values);
  } else {
    updateMember(values);
  }
}

// ---------- Edit / renew modes ----------

function fillForm(member) {
  ["full_name", "date_of_birth", "phone", "email", "membership_type", "training", "start_date"].forEach((name) => {
    form[name].value = member[name];
  });
  form.guardian_name.value = member.guardian_name || "";
  form.guardian_phone.value = member.guardian_phone || "";
  form.has_injury.checked = member.has_injury;
  form.injury_details.value = member.injury_details || "";
  updateGuardianSection({ announceChange: false });
  updateInjurySection();
  updateExpiryPreview();
}

function showRenewSummary() {
  const label = MEMBERSHIP_LABELS[currentMember.membership_type];
  const verb = currentMember.status === "expired" ? "expired on" : "expires on";
  const renewSummary = document.getElementById("renew-summary");
  renewSummary.textContent =
    `${currentMember.full_name}: ${label} membership, ${verb} ${formatDate(currentMember.expiry_date)}. ` +
    "The renewal starts today.";
  renewSummary.hidden = false;
}

function setHeading(title) {
  document.getElementById("page-title").textContent = title;
  document.title = `${title} – Boxing Gym records`;
  // This page is not "Register member" when editing an existing record.
  document.getElementById("register-nav-link").removeAttribute("aria-current");
}

function applyRenewMode() {
  setHeading(`Renew membership`);
  document.getElementById("personal-fieldset").hidden = true;
  document.getElementById("health-fieldset").hidden = true;
  document.getElementById("training-field").hidden = true;
  document.querySelector(".required-note").textContent = "Choose the membership length. The renewal starts today.";
  form.start_date.value = todayIso();
  form.start_date.readOnly = true;
  saveButton.textContent = "Renew membership";
  updateExpiryPreview();
  showRenewSummary();
}

async function loadExistingMember() {
  const loading = document.getElementById("form-loading");
  const cancel = document.getElementById("cancel-link");
  form.hidden = true;
  loading.hidden = false;
  cancel.href = params.get("renew") === "1" ? "checkin.html" : "members.html";

  try {
    currentMember = await api.get(`/api/members/${encodeURIComponent(memberId)}`);
    fillForm(currentMember);
    if (mode === "renew") {
      applyRenewMode();
    } else {
      setHeading(`Edit ${currentMember.full_name}`);
      saveButton.textContent = "Save changes";
    }
    form.hidden = false;
  } catch (error) {
    showMessage("error", error.message);
    announceError(error.message);
  } finally {
    loading.hidden = true;
  }
}

function init() {
  linkSummaryToFields(summary);
  form.addEventListener("submit", onSubmit);
  form.date_of_birth.max = todayIso();
  form.date_of_birth.addEventListener("change", () => updateGuardianSection({ announceChange: true }));
  form.has_injury.addEventListener("change", updateInjurySection);
  form.membership_type.addEventListener("change", updateExpiryPreview);
  form.start_date.addEventListener("change", updateExpiryPreview);

  if (mode === "create") {
    resetForNextMember();
  } else {
    loadExistingMember();
  }
}

if (getSession()) {
  init();
}
