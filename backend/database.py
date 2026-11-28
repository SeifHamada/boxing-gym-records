"""SQLite connection, schema, date helpers and fake seed data."""

import calendar
import random
import sqlite3
from datetime import date, datetime, timedelta
from pathlib import Path

# The database file lives in data/ (ignored by git), next to the backend folder.
DB_PATH = Path(__file__).resolve().parent.parent / "data" / "gym.db"

MEMBERSHIP_MONTHS = {"1_month": 1, "3_months": 3, "6_months": 6, "12_months": 12}
TRAINING_TYPES = ("boxing", "gym", "boxing_gym")
EXPIRING_WINDOW_DAYS = 7
SEED_MEMBER_COUNT = 200

SCHEMA = """
CREATE TABLE IF NOT EXISTS members (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name       TEXT    NOT NULL,
    date_of_birth   TEXT    NOT NULL,
    phone           TEXT    NOT NULL,
    email           TEXT    NOT NULL,
    membership_type TEXT    NOT NULL,
    training        TEXT    NOT NULL,
    start_date      TEXT    NOT NULL,
    expiry_date     TEXT    NOT NULL,
    guardian_name   TEXT,
    guardian_phone  TEXT,
    has_injury      INTEGER NOT NULL DEFAULT 0,
    injury_details  TEXT
);

CREATE TABLE IF NOT EXISTS checkins (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id     INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    class_type    TEXT    NOT NULL,
    checked_in_at TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_checkins_time ON checkins(checked_in_at);
"""


def add_months(start: date, months: int) -> date:
    """Add calendar months, clamping to the last day of shorter months (31 Jan + 1 = 28 Feb)."""
    month_index = start.month - 1 + months
    year = start.year + month_index // 12
    month = month_index % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def age_on(birth: date, today: date) -> int:
    """Age in whole years; one less if this year's birthday has not happened yet."""
    return today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))


def status_sql() -> str:
    """SQL expression for the calculated membership status (never stored, so it can't go stale)."""
    return (
        "CASE WHEN expiry_date < :today THEN 'expired' "
        "WHEN expiry_date <= :expiring_until THEN 'expiring' "
        "ELSE 'active' END"
    )


def status_params(today: date | None = None) -> dict:
    """Values for the :today and :expiring_until placeholders used by status_sql()."""
    today = today or date.today()
    return {
        "today": today.isoformat(),
        "expiring_until": (today + timedelta(days=EXPIRING_WINDOW_DAYS)).isoformat(),
    }


def get_connection() -> sqlite3.Connection:
    # FastAPI may open the connection (dependency) and use it (route) on different worker
    # threads; each request still has its own connection, so this is safe.
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def get_db():
    """FastAPI dependency: one connection per request."""
    conn = get_connection()
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    """Create the data folder and tables, and add the seed data the first time only."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = get_connection()
    try:
        conn.executescript(SCHEMA)
        has_members = conn.execute("SELECT 1 FROM members LIMIT 1").fetchone()
        if not has_members:
            _seed(conn)
            conn.commit()
    finally:
        conn.close()


# --- Seed data: all names and numbers are invented (random first + family name combinations).
# Phones follow the Egyptian mobile format but all sit in one obviously fake block
# (010 0000 0xxx), and emails use the reserved example.com domain.

FIRST_NAMES = [
    "Ahmed", "Mohamed", "Mahmoud", "Omar", "Youssef", "Karim", "Mostafa", "Hussein", "Ali", "Tarek",
    "Amr", "Khaled", "Ziad", "Hazem", "Adham", "Marwan", "Sherif", "Ehab", "Seif", "Yehia",
    "Nour", "Mariam", "Salma", "Yasmin", "Farida", "Habiba", "Menna", "Nariman", "Dina", "Rana",
    "Hana", "Laila", "Malak", "Jana", "Reem", "Nada", "Heba", "Sherry", "Sara", "Mai",
]

LAST_NAMES = [
    "Hamada", "Mahmoud", "Ibrahim", "Abdelrahman", "El-Sayed", "Ismail", "Fahmy", "Mansour", "Saleh", "Naguib",
    "Farouk", "Shawky", "Kamal", "Ezzat", "Helmy", "Soliman", "Gamal", "Zaki", "Hegazy", "El-Masry",
    "Abdallah", "Ragab", "Fouad", "Tawfik", "Sabry", "Badawy", "Ashour", "Lotfy", "Abdelaziz", "Nasser",
]


def _fake_phone(suffix: int) -> str:
    return f"010 0000 0{suffix:03d}"


def _seed(conn: sqlite3.Connection) -> None:
    """Insert the fake members. A fixed random seed means every fresh database looks the same."""
    rng = random.Random(42)
    today = date.today()
    phone_suffixes = rng.sample(range(1000), SEED_MEMBER_COUNT)
    member_ids = []

    for suffix in phone_suffixes:
        first, last = rng.choice(FIRST_NAMES), rng.choice(LAST_NAMES)
        dob = today - timedelta(days=rng.randint(12 * 365, 60 * 365))
        membership_type = rng.choices(list(MEMBERSHIP_MONTHS), weights=[3, 3, 4, 2])[0]
        # Spread expiry dates so the list has a mix of active, expiring and expired members.
        if rng.random() < 0.08:
            expiry = today + timedelta(days=rng.randint(0, EXPIRING_WINDOW_DAYS))
        else:
            expiry = today + timedelta(days=rng.randint(-90, 330))
        start = add_months(expiry, -MEMBERSHIP_MONTHS[membership_type])
        under_18 = age_on(dob, today) < 18
        has_injury = rng.random() < 0.12

        cursor = conn.execute(
            """INSERT INTO members (full_name, date_of_birth, phone, email, membership_type, training,
               start_date, expiry_date, guardian_name, guardian_phone, has_injury, injury_details)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                f"{first} {last}",
                dob.isoformat(),
                _fake_phone(suffix),
                f"{first}.{last.replace('-', '')}{suffix}@example.com".lower(),
                membership_type,
                rng.choice(TRAINING_TYPES),
                start.isoformat(),
                expiry.isoformat(),
                f"{rng.choice(FIRST_NAMES)} {last}" if under_18 else None,
                _fake_phone(rng.randint(0, 999)) if under_18 else None,
                int(has_injury),
                "Old shoulder strain, avoid heavy pad work." if has_injury else None,
            ),
        )
        if expiry >= today:
            member_ids.append(cursor.lastrowid)

    _seed_checkins(conn, rng, member_ids)


def ensure_todays_checkins(conn: sqlite3.Connection) -> None:
    """Demo data: if there are no check-ins today, add sample ones so the pages are never empty."""
    today = date.today().isoformat()
    has_today = "SELECT 1 FROM checkins WHERE substr(checked_in_at, 1, 10) = ? LIMIT 1"
    if conn.execute(has_today, (today,)).fetchone():
        return
    # The dashboard sends two requests at once, so take the write lock and look again
    # before adding anything. This stops both requests adding a set.
    conn.execute("BEGIN IMMEDIATE")
    try:
        if not conn.execute(has_today, (today,)).fetchone():
            rows = conn.execute("SELECT id FROM members WHERE expiry_date >= ?", (today,)).fetchall()
            _seed_checkins(conn, random.Random(), [row[0] for row in rows])
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def _seed_checkins(conn: sqlite3.Connection, rng: random.Random, member_ids: list[int]) -> None:
    """Add about 30 check-ins from earlier today, for members whose membership is still valid."""
    now = datetime.now().replace(microsecond=0)
    minutes_since_midnight = now.hour * 60 + now.minute
    for member_id in rng.sample(member_ids, min(30, len(member_ids))):
        # Random time within the last 10 hours, but never before midnight or in the future.
        training = conn.execute("SELECT training FROM members WHERE id = ?", (member_id,)).fetchone()[0]
        checked_in_at = now - timedelta(minutes=rng.randint(0, min(minutes_since_midnight, 600)))
        conn.execute(
            "INSERT INTO checkins (member_id, class_type, checked_in_at) VALUES (?, ?, ?)",
            (member_id, training, checked_in_at.isoformat()),
        )
