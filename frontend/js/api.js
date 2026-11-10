// Thin wrapper around fetch for the JSON API. Adds the session token, turns error
// responses ({"errors": [{field, message}]}) into an ApiError, and sends staff back to
// the sign-in page when their session has ended.

const SESSION_KEY = "gym-session";

export class ApiError extends Error {
  constructor(status, errors, body) {
    super(errors[0]?.message || "Something went wrong");
    this.status = status;
    this.errors = errors;
    this.body = body;
  }
}

export function getSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}

export function saveSession(session) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

export async function request(method, path, body) {
  const session = getSession();
  const headers = { Accept: "application/json" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (session) {
    headers.Authorization = `Bearer ${session.token}`;
  }

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, [{ field: null, message: "Cannot reach the server. Check the connection and try again." }]);
  }

  if (response.status === 204) {
    return null;
  }
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    // An expired session on any page other than sign-in goes straight back to sign-in.
    if (response.status === 401 && session) {
      clearSession();
      window.location.replace("index.html");
    }
    const errors = Array.isArray(data.errors) && data.errors.length
      ? data.errors
      : [{ field: null, message: "Something went wrong. Try again." }];
    throw new ApiError(response.status, errors, data);
  }
  // Expected rejections (wrong password, possible duplicate, expired membership) arrive as
  // 200 with ok: false so the console stays clean; they are handled like any other error.
  if (data && data.ok === false) {
    throw new ApiError(response.status, data.errors, data);
  }
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body) => request("POST", path, body),
  put: (path, body) => request("PUT", path, body),
  delete: (path) => request("DELETE", path),
};
