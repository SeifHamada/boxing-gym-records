// Simulated sign-in and the signed-in page shell.
// On index.html it runs the sign-in form; on every other page it checks there is a session,
// shows who is signed in, wires up "Sign out" and hides manager-only controls.

import { announce } from "./announcer.js";
import { ApiError, api, clearSession, getSession, saveSession } from "./api.js";
import { clearErrors, linkSummaryToFields, setBusy, showErrors } from "./ui.js";

// Short artificial pause so staff see the "Signing in..." state (sign-in is simulated).
const SIGN_IN_DELAY_MS = 800;
const ROLE_LABELS = { manager: "Manager", front_desk: "Front desk" };

export function isManager() {
  return getSession()?.role === "manager";
}

function requireSession() {
  const session = getSession();
  if (!session) {
    window.location.replace("index.html");
  }
  return session;
}

function initShell() {
  const session = requireSession();
  if (!session) {
    return;
  }
  const userLabel = document.getElementById("current-user");
  if (userLabel) {
    userLabel.textContent = `${session.display_name} · ${ROLE_LABELS[session.role]}`;
  }
  document.getElementById("sign-out")?.addEventListener("click", () => {
    clearSession();
    window.location.href = "index.html";
  });
  if (!isManager()) {
    document.querySelectorAll("[data-manager-only]").forEach((element) => {
      element.hidden = true;
    });
  }
}

function wait(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

// Same rule as the server: any username made of letters only, and any password.
const USERNAME_PATTERN = /^[A-Za-z]+$/;

// Says exactly what is wrong with the username, or returns null if it is fine.
function usernameProblem(username) {
  if (!username) {
    return "Enter a username";
  }
  if (username.includes(" ")) {
    return "Username can't contain spaces";
  }
  if (/\d/.test(username)) {
    return "Username can't contain numbers";
  }
  if (!USERNAME_PATTERN.test(username)) {
    return "Username can only contain letters";
  }
  return null;
}

function validateSignIn(form) {
  const errors = [];
  const problem = usernameProblem(form.username.value.trim());
  if (problem) {
    errors.push({ field: "username", message: problem });
  }
  if (!form.password.value) {
    errors.push({ field: "password", message: "Enter a password" });
  }
  return errors;
}

function initSignIn(form) {
  if (getSession()) {
    window.location.replace("dashboard.html");
    return;
  }
  const summary = document.getElementById("error-summary");
  const submit = form.querySelector("[type=submit]");
  linkSummaryToFields(summary);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errors = validateSignIn(form);
    if (errors.length) {
      showErrors(form, summary, errors);
      return;
    }

    clearErrors(form, summary);
    const restore = setBusy(submit, "Signing in…");
    announce("Signing in");
    try {
      const [session] = await Promise.all([
        api.post("/api/login", { username: form.username.value.trim(), password: form.password.value }),
        wait(SIGN_IN_DELAY_MS),
      ]);
      saveSession(session);
      window.location.href = "dashboard.html";
    } catch (error) {
      restore();
      const errorsToShow = error instanceof ApiError ? error.errors : [{ field: null, message: "Sign in failed. Try again." }];
      showErrors(form, summary, errorsToShow);
    }
  });
}

const signInForm = document.getElementById("signin-form");
if (signInForm) {
  initSignIn(signInForm);
} else {
  initShell();
}
