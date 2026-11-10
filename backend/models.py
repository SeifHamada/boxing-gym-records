"""Pydantic request/response schemas and the field-level validation rules.

Pydantic checks the shape and types; the friendly, field-specific messages come from the
validate_fields() methods so every error can be attached to the matching input on the page.
The same rules are repeated in frontend/js/form.js so most mistakes are caught before sending.
"""

import re
from datetime import date

from pydantic import BaseModel

from database import MEMBERSHIP_MONTHS, TRAINING_TYPES, age_on

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_PATTERN = re.compile(r"^\+?[0-9 ()-]+$")
MIN_PHONE_DIGITS = 10
MAX_PHONE_DIGITS = 15
MAX_TEXT_LENGTH = 120


class FieldError(BaseModel):
    """One error message. field is the input's id on the page, or None for a page-level error."""

    field: str | None
    message: str


def phone_digits(value: str) -> str:
    # Keep only the digits, so "010 0000 0123" and "01000000123" count as the same number.
    return re.sub(r"\D", "", value)


def parse_date(value: str) -> date | None:
    """Return the date, or None if the text is not a real YYYY-MM-DD date."""
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _check_phone(value: str, field: str, label: str) -> FieldError | None:
    if not value:
        return FieldError(field=field, message=f"Enter {label}")
    digit_count = len(phone_digits(value))
    if not PHONE_PATTERN.match(value) or not MIN_PHONE_DIGITS <= digit_count <= MAX_PHONE_DIGITS:
        return FieldError(field=field, message=f"Enter {label} like 010 0000 0123")
    return None


# Text fields default to "" so a missing field reaches validate_fields() and gets our own
# message, instead of Pydantic's generic "Field required".


class LoginIn(BaseModel):
    username: str = ""
    password: str = ""


class LoginOut(BaseModel):
    token: str
    username: str
    display_name: str
    role: str


class CheckinIn(BaseModel):
    member_id: int


class RenewIn(BaseModel):
    """Renewal: the membership restarts today for the chosen length."""

    renew: bool = True
    membership_type: str = ""

    def validate_fields(self) -> list[FieldError]:
        if self.membership_type not in MEMBERSHIP_MONTHS:
            return [FieldError(field="membership_type", message="Choose a membership length")]
        return []


class MemberIn(BaseModel):
    """The register / edit member form."""

    full_name: str = ""
    date_of_birth: str = ""
    phone: str = ""
    email: str = ""
    membership_type: str = ""
    training: str = ""
    start_date: str = ""
    guardian_name: str = ""
    guardian_phone: str = ""
    has_injury: bool = False
    injury_details: str = ""
    # Set when staff choose "Save anyway" after the duplicate-member warning.
    confirm_duplicate: bool = False

    def cleaned(self) -> "MemberIn":
        """Return a copy with surrounding whitespace removed from every text field."""
        stripped = {k: v.strip() if isinstance(v, str) else v for k, v in self.model_dump().items()}
        return MemberIn(**stripped)

    def is_under_18(self, today: date) -> bool:
        birth = parse_date(self.date_of_birth)
        return birth is not None and age_on(birth, today) < 18

    def validate_fields(self, today: date) -> list[FieldError]:
        """Check every field and return all the problems found (empty list if none)."""
        errors: list[FieldError] = []

        if not self.full_name:
            errors.append(FieldError(field="full_name", message="Enter the member's full name"))
        elif len(self.full_name) > MAX_TEXT_LENGTH:
            errors.append(FieldError(field="full_name", message="Full name must be 120 characters or fewer"))

        birth = parse_date(self.date_of_birth)
        if not self.date_of_birth:
            errors.append(FieldError(field="date_of_birth", message="Enter the date of birth"))
        elif birth is None:
            errors.append(FieldError(field="date_of_birth", message="Enter a real date of birth"))
        elif birth >= today:
            errors.append(FieldError(field="date_of_birth", message="Date of birth must be in the past"))

        # Guardian details are only required when the member is under 18.
        if self.is_under_18(today):
            if not self.guardian_name:
                errors.append(FieldError(field="guardian_name", message="Enter the guardian's full name"))
            guardian_error = _check_phone(self.guardian_phone, "guardian_phone", "the guardian's phone number")
            if guardian_error:
                errors.append(guardian_error)

        phone_error = _check_phone(self.phone, "phone", "a phone number")
        if phone_error:
            errors.append(phone_error)

        if not self.email:
            errors.append(FieldError(field="email", message="Enter an email address"))
        elif not EMAIL_PATTERN.match(self.email):
            errors.append(FieldError(field="email", message="Enter an email address like name@example.com"))

        if self.membership_type not in MEMBERSHIP_MONTHS:
            errors.append(FieldError(field="membership_type", message="Choose a membership length"))
        if self.training not in TRAINING_TYPES:
            errors.append(FieldError(field="training", message="Choose the type of training"))

        if not self.start_date:
            errors.append(FieldError(field="start_date", message="Enter the start date"))
        elif parse_date(self.start_date) is None:
            errors.append(FieldError(field="start_date", message="Enter a real start date"))

        if self.has_injury and not self.injury_details:
            errors.append(FieldError(field="injury_details", message="Describe the injury"))

        return errors
