# Boxing Gym – member records

An accessible records tool for a boxing gym front desk: sign in, register members, check them in at the door, look them up, renew and manage memberships.

- Front end: plain HTML, CSS and JavaScript (ES modules), no framework.
- Back end: FastAPI (Python) with SQLite (`data/gym.db`, created and seeded with 200 fake members on first run).

**Live site:** https://boxingrec.dpdns.org (Oracle Cloud VM, Nginx + Let's Encrypt HTTPS, systemd service; configs in `deploy/`).

## Run locally

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
uvicorn main:app --reload
```

Open http://127.0.0.1:8000. To start again with fresh seed data, stop the server and delete `data/gym.db`.

## Sign-in (simulated)

There are no real accounts. Any username made of letters only (no numbers, spaces or symbols) with any password signs you in, after a short "Signing in…" delay.

Everyone signs in as **manager**, so every feature can be tested: dashboard, check-in, registering, searching, renewing, editing and deleting members. The code still supports a more limited front desk role (no editing or deleting); it is just not handed out at sign-in.

## Rules worth knowing

- Membership lengths: 1, 3, 6 or 12 months (default 6). Expiry = start date + length.
- Status is calculated from the expiry date, never stored: **expired** before today, **expiring** within the next 7 days, otherwise **active**.
- Renewing restarts the membership from today.
- Expired members cannot check in until they are renewed.
- Registering someone with the same name and phone as an existing member shows a warning; staff can cancel or save anyway.
- Deleting a member also deletes their check-in history.

## Accessibility decisions

- Every page: skip link, `header`/`nav`/`main`/`footer` landmarks, one `h1`, no skipped heading levels.
- One shared announcer (`js/announcer.js`) with one polite and one assertive live region per page.
- Failed submit: inline errors above each field plus an error summary that receives focus.
- After a check-in, focus returns to the search box for the next person.
- Dialogs use the native `<dialog>` with `showModal()`; focus starts on Cancel and returns to the opener.
- Sortable headers are `<button>`s inside `<th>` with `aria-sort` on the active column.
- Status is always shown as text plus a differently shaped icon, never colour alone.
- **Table on small screens:** the members table keeps its columns and scrolls horizontally inside a labelled region (`role="region"`, `tabindex="0"`), so keyboard users can focus it and scroll with the arrow keys. The page itself never scrolls sideways.
- Animations are switched off when `prefers-reduced-motion` is set.

## API

| Method | Path | Notes |
|--------|------|-------|
| POST | /api/login | Simulated: any letters-only username + any password, returns a session token |
| GET | /api/members | `search`, `status`, `sort`, `order`, `page`, `page_size` |
| GET | /api/members/{id} | |
| POST | /api/members | Register; `ok: false` with `duplicate` if name + phone already exist |
| PUT | /api/members/{id} | Edit (manager) or `{"renew": true, "membership_type": ...}` |
| DELETE | /api/members/{id} | Manager only |
| POST | /api/checkins | `{"member_id": ...}`; `ok: false` if the membership has expired |
| GET | /api/checkins | Recent check-ins, `limit`, `today=true` for today's only |
| GET | /api/summary | Counts for the dashboard |

Errors always look like `{"errors": [{"field": "phone", "message": "Enter a phone number like 010 0000 0123"}]}` (`field` is `null` for page-level errors).

Expected "no" answers during normal desk work (wrong password, possible duplicate, expired membership) are sent as HTTP 200 with `"ok": false` plus the same `errors` list. The browser console logs every 4xx response as a failed request, so this keeps the console clean while the front end still treats them as errors.

All member data is invented. Names are random Egyptian first + family name combinations, phone numbers follow the Egyptian mobile format but all sit in one obviously fake block (010 0000 0xxx), and emails use example.com.
