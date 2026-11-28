"""Boxing Gym records API (FastAPI) and static file server for the front end.

Run from the backend folder:  uvicorn main:app --reload
Every error response has the shape {"errors": [{"field": ..., "message": ...}]} so the
front end can attach each message to the matching input (field is null for page-level errors).
"""

import re
import secrets
import sqlite3
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path
from typing import Literal

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from database import (
    MEMBERSHIP_MONTHS,
    add_months,
    ensure_todays_checkins,
    get_db,
    init_db,
    status_params,
    status_sql,
)
from models import CheckinIn, FieldError, LoginIn, LoginOut, MemberIn, RenewIn, phone_digits

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

# Simulated sign-in, as allowed by the brief: any username made of letters only, with any
# password, is accepted. Everyone signs in as manager so every feature can be tested.
USERNAME_PATTERN = re.compile(r"^[A-Za-z]+$")
SIGNED_IN_ROLE = "manager"
# token -> user. Kept in memory on purpose: signing in is simulated, so a server restart
# simply asks staff to sign in again.
SESSIONS: dict[str, dict] = {}

# Allowed sort keys and the SQL used for each. Only these fixed strings can reach ORDER BY,
# so text from the request is never placed into the query.
SORT_COLUMNS = {
    "full_name": "full_name COLLATE NOCASE",
    "phone": "phone",
    "membership_type": "CASE membership_type WHEN '1_month' THEN 1 WHEN '3_months' THEN 3 "
    "WHEN '6_months' THEN 6 ELSE 12 END",
    "status": "CASE status WHEN 'active' THEN 0 WHEN 'expiring' THEN 1 ELSE 2 END",
    "expiry_date": "expiry_date",
}


class ApiError(Exception):
    """Raised by the routes; turned into the standard {"errors": [...]} response below.
    Anything passed in extra (for example the duplicate member) is added to the body."""

    def __init__(self, status_code: int, errors: list[FieldError], **extra):
        self.status_code = status_code
        self.errors = errors
        self.extra = extra


def page_error(status_code: int, message: str, **extra) -> ApiError:
    """An error about the whole request rather than one form field."""
    return ApiError(status_code, [FieldError(field=None, message=message)], **extra)


def rejected(message: str, **extra) -> ApiError:
    """An expected "no" during normal desk work (possible duplicate, expired membership).
    Sent as 200 with ok: false so the browser console does not log it as a
    failed request; the front end treats it exactly like an error response."""
    return page_error(200, message, ok=False, **extra)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Create the tables (and the seed data on first run) before the server takes requests.
    init_db()
    yield


app = FastAPI(title="Boxing Gym records", lifespan=lifespan)


@app.exception_handler(ApiError)
async def handle_api_error(_request: Request, exc: ApiError) -> JSONResponse:
    body = {"errors": [e.model_dump() for e in exc.errors], **exc.extra}
    return JSONResponse(status_code=exc.status_code, content=body)


# Type errors caught by Pydantic (for example text where a number is expected) are
# reshaped so they look the same as our own validation errors.
@app.exception_handler(RequestValidationError)
async def handle_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [_pydantic_error(err) for err in exc.errors()]
    return JSONResponse(status_code=422, content={"errors": errors})


# FastAPI's own errors, such as 404 for an unknown route, use the same shape too.
@app.exception_handler(HTTPException)
async def handle_http_error(_request: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"errors": [{"field": None, "message": str(exc.detail)}]},
    )


def _pydantic_error(err: dict) -> dict:
    # The error location looks like ("body", "phone"); the last name in it is the field.
    field = next((str(part) for part in reversed(err["loc"]) if isinstance(part, str)), None)
    if field in ("body", "query"):
        field = None
    return {"field": field, "message": "Enter a valid value"}


# --- Auth helpers -----------------------------------------------------------------------------


def current_user(authorization: str = Header(default="")) -> dict:
    """Dependency for every protected route: reads the "Authorization: Bearer <token>" header
    sent by the front end and returns the signed-in user, or 401 if the token is unknown."""
    token = authorization.removeprefix("Bearer ").strip()
    user = SESSIONS.get(token)
    if not user:
        raise page_error(401, "Your session has ended. Sign in again.")
    return user


def require_manager(user: dict = Depends(current_user)) -> dict:
    """Same as current_user, but only the manager gets through (403 for front desk)."""
    if user["role"] != "manager":
        raise page_error(403, "Only a manager can do this.")
    return user


# --- Row helpers ------------------------------------------------------------------------------


def member_dict(row: sqlite3.Row) -> dict:
    member = dict(row)
    # SQLite stores booleans as 0/1, so turn it back into True/False for the JSON.
    member["has_injury"] = bool(member["has_injury"])
    return member


def fetch_member(db: sqlite3.Connection, member_id: int) -> dict:
    """Load one member with their calculated status, or raise 404 if they do not exist."""
    row = db.execute(
        f"SELECT *, {status_sql()} AS status FROM members WHERE id = :id",
        {"id": member_id, **status_params()},
    ).fetchone()
    if row is None:
        raise page_error(404, "That member no longer exists.")
    return member_dict(row)


def member_values(member: MemberIn, today: date) -> dict:
    """Turn a validated form into the column values to store, including the calculated expiry."""
    start = date.fromisoformat(member.start_date)
    under_18 = member.is_under_18(today)
    return {
        "full_name": member.full_name,
        "date_of_birth": member.date_of_birth,
        "phone": member.phone,
        "email": member.email,
        "membership_type": member.membership_type,
        "training": member.training,
        "start_date": member.start_date,
        "expiry_date": add_months(start, MEMBERSHIP_MONTHS[member.membership_type]).isoformat(),
        # Guardian and injury details are only kept when their section applies.
        "guardian_name": member.guardian_name if under_18 else None,
        "guardian_phone": member.guardian_phone if under_18 else None,
        "has_injury": int(member.has_injury),
        "injury_details": member.injury_details if member.has_injury else None,
    }


def validated_member(member: MemberIn) -> tuple[MemberIn, date]:
    """Trim the form and run every rule; raise 422 listing all problems, not just the first."""
    today = date.today()
    member = member.cleaned()
    errors = member.validate_fields(today)
    if errors:
        raise ApiError(422, errors)
    return member, today


# --- Routes -----------------------------------------------------------------------------------


def _username_problem(username: str) -> str | None:
    """Say exactly what is wrong with the username, or None if it is fine.
    Mirrors validateSignIn() in frontend/js/auth.js."""
    if not username:
        return "Enter a username"
    if " " in username:
        return "Username can't contain spaces"
    if any(char.isdigit() for char in username):
        return "Username can't contain numbers"
    if not USERNAME_PATTERN.match(username):
        return "Username can only contain letters"
    return None


@app.post("/api/login", response_model=LoginOut)
def login(credentials: LoginIn) -> LoginOut:
    username = credentials.username.strip()
    errors = []
    username_problem = _username_problem(username)
    if username_problem:
        errors.append(FieldError(field="username", message=username_problem))
    if not credentials.password:
        errors.append(FieldError(field="password", message="Enter a password"))
    if errors:
        raise ApiError(422, errors)

    # A new random token for each sign-in; the browser sends it back with every request.
    token = secrets.token_urlsafe(24)
    session = {"username": username.lower(), "display_name": username.capitalize(), "role": SIGNED_IN_ROLE}
    SESSIONS[token] = session
    return LoginOut(token=token, **session)


@app.get("/api/members")
def list_members(
    search: str = "",
    status: Literal["", "active", "expiring", "expired"] = "",
    sort: Literal["full_name", "phone", "membership_type", "status", "expiry_date"] = "full_name",
    order: Literal["asc", "desc"] = "asc",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(current_user),
) -> dict:
    """One page of members for the members list and the check-in search."""
    params = {**status_params()}
    conditions = []
    search = search.strip()
    # Search matches part of the name, or part of the phone number with spaces ignored.
    # All values go in as named parameters, never pasted into the SQL text.
    if search:
        digits = phone_digits(search)
        params["name"] = f"%{search}%"
        name_match = "full_name LIKE :name"
        if digits:
            params["digits"] = f"%{digits}%"
            conditions.append(f"({name_match} OR REPLACE(phone, ' ', '') LIKE :digits)")
        else:
            conditions.append(name_match)
    if status:
        params["status"] = status
        conditions.append("status = :status")

    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    # Status is worked out in a subquery so it can be filtered and sorted like a normal column.
    base = f"SELECT * FROM (SELECT *, {status_sql()} AS status FROM members) {where}"
    total = db.execute(f"SELECT COUNT(*) FROM ({base})", params).fetchone()[0]
    total_all = db.execute("SELECT COUNT(*) FROM members").fetchone()[0]

    direction = "DESC" if order == "desc" else "ASC"
    params.update(limit=page_size, offset=(page - 1) * page_size)
    # Name and id are added as tie-breakers so rows with equal values keep a stable order
    # between pages.
    rows = db.execute(
        f"{base} ORDER BY {SORT_COLUMNS[sort]} {direction}, full_name COLLATE NOCASE, id "
        "LIMIT :limit OFFSET :offset",
        params,
    ).fetchall()

    return {
        "items": [member_dict(row) for row in rows],
        "total": total,
        "total_all": total_all,
        "page": page,
        "page_size": page_size,
        "pages": max(1, -(-total // page_size)),  # rounds up; an empty result still has page 1
    }


@app.get("/api/members/{member_id}")
def get_member(
    member_id: int,
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(current_user),
) -> dict:
    return fetch_member(db, member_id)


@app.post("/api/members", status_code=201)
def create_member(
    member: MemberIn,
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(current_user),
) -> dict:
    member, today = validated_member(member)

    # Same name and phone as an existing member: warn first, unless staff already chose
    # "Save anyway" on the warning dialog.
    if not member.confirm_duplicate:
        duplicate = db.execute(
            f"SELECT *, {status_sql()} AS status FROM members "
            "WHERE LOWER(full_name) = LOWER(:name) AND REPLACE(phone, ' ', '') = :digits",
            {"name": member.full_name, "digits": phone_digits(member.phone), **status_params()},
        ).fetchone()
        if duplicate:
            raise rejected(
                "A member with this name and phone number already exists",
                duplicate=member_dict(duplicate),
            )

    values = member_values(member, today)
    # The column names come from member_values(), not from the request, so building the
    # statement this way is safe; the values themselves are still parameters.
    columns = ", ".join(values)
    placeholders = ", ".join(f":{name}" for name in values)
    cursor = db.execute(f"INSERT INTO members ({columns}) VALUES ({placeholders})", values)
    db.commit()
    return fetch_member(db, cursor.lastrowid)


@app.put("/api/members/{member_id}")
def update_member(
    member_id: int,
    body: dict = Body(...),
    db: sqlite3.Connection = Depends(get_db),
    user: dict = Depends(current_user),
) -> dict:
    """Renew a membership (any staff) or edit the whole record (manager only)."""
    existing = fetch_member(db, member_id)

    # The body is read as a plain dict first because it can be one of two shapes:
    # {"renew": true, "membership_type": ...} or the full member form.
    try:
        if body.get("renew"):
            return _renew(db, existing, RenewIn.model_validate(body))
        if user["role"] != "manager":
            raise page_error(403, "Only a manager can edit member details.")
        member, today = validated_member(MemberIn.model_validate(body))
    except ValidationError as exc:
        raise ApiError(422, [FieldError(**_pydantic_error(err)) for err in exc.errors()]) from exc

    values = member_values(member, today)
    assignments = ", ".join(f"{name} = :{name}" for name in values)
    db.execute(f"UPDATE members SET {assignments} WHERE id = :id", {**values, "id": member_id})
    db.commit()
    return fetch_member(db, member_id)


def _renew(db: sqlite3.Connection, existing: dict, renewal: RenewIn) -> dict:
    """Restart the membership from today for the chosen length."""
    errors = renewal.validate_fields()
    if errors:
        raise ApiError(422, errors)
    today = date.today()
    expiry = add_months(today, MEMBERSHIP_MONTHS[renewal.membership_type])
    db.execute(
        "UPDATE members SET membership_type = ?, start_date = ?, expiry_date = ? WHERE id = ?",
        (renewal.membership_type, today.isoformat(), expiry.isoformat(), existing["id"]),
    )
    db.commit()
    return fetch_member(db, existing["id"])


@app.delete("/api/members/{member_id}", status_code=204)
def delete_member(
    member_id: int,
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(require_manager),
) -> Response:
    fetch_member(db, member_id)  # 404 if the member was already deleted
    # Check-in history goes too (ON DELETE CASCADE).
    db.execute("DELETE FROM members WHERE id = ?", (member_id,))
    db.commit()
    return Response(status_code=204)


@app.post("/api/checkins", status_code=201)
def create_checkin(
    checkin: CheckinIn,
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(current_user),
) -> dict:
    """Record a check-in. Members with an expired membership are turned away."""
    member = fetch_member(db, checkin.member_id)
    if member["status"] == "expired":
        raise rejected(f"{member['full_name']}'s membership has expired. Renew it before checking in.")
    checked_in_at = datetime.now().replace(microsecond=0).isoformat()
    # The class recorded is the member's own training type (agreed: no extra choice at the desk).
    cursor = db.execute(
        "INSERT INTO checkins (member_id, class_type, checked_in_at) VALUES (?, ?, ?)",
        (member["id"], member["training"], checked_in_at),
    )
    db.commit()
    return {
        "id": cursor.lastrowid,
        "member_id": member["id"],
        "full_name": member["full_name"],
        "class_type": member["training"],
        "checked_in_at": checked_in_at,
    }


@app.get("/api/checkins")
def recent_checkins(
    limit: int = Query(default=8, ge=1, le=500),
    today: bool = False,
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(current_user),
) -> list[dict]:
    """Recent check-ins, newest first. today=true limits them to today's date."""
    ensure_todays_checkins(db)
    where = "WHERE substr(c.checked_in_at, 1, 10) = :today" if today else ""
    rows = db.execute(
        f"""SELECT c.id, c.member_id, c.class_type, c.checked_in_at,
                   m.full_name, m.phone, m.membership_type, m.expiry_date
            FROM checkins c JOIN members m ON m.id = c.member_id
            {where}
            ORDER BY c.checked_in_at DESC, c.id DESC LIMIT :limit""",
        {"today": date.today().isoformat(), "limit": limit},
    ).fetchall()
    return [dict(row) for row in rows]


@app.get("/api/summary")
def summary(
    db: sqlite3.Connection = Depends(get_db),
    _user: dict = Depends(current_user),
) -> dict:
    """Figures for the dashboard."""
    ensure_todays_checkins(db)
    # Count members per status in one query, e.g. {"active": 143, "expiring": 16, ...}.
    counts = dict(
        db.execute(
            f"SELECT status, COUNT(*) FROM (SELECT {status_sql()} AS status FROM members) GROUP BY status",
            status_params(),
        ).fetchall()
    )
    checkins_today = db.execute(
        "SELECT COUNT(*) FROM checkins WHERE substr(checked_in_at, 1, 10) = ?",
        (date.today().isoformat(),),
    ).fetchone()[0]
    return {
        "active": counts.get("active", 0),
        "expiring": counts.get("expiring", 0),
        "expired": counts.get("expired", 0),
        "checkins_today": checkins_today,
    }


# Mounted last so the /api routes above take priority. html=True serves index.html at "/".
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
