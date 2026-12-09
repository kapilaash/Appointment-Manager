"""An organisation's own words: what it calls its staff, its clients and a booking.

A chess academy says Coach / Student / Demo class; a clinic might say Doctor / Patient /
Appointment. Messages and screens use these instead of fixed words.
"""

from dataclasses import dataclass
from typing import Any

DEFAULTS = {
    "staff": "Coach",
    "staff_plural": "Coaches",
    "client": "Student",
    "client_plural": "Students",
    "session": "Appointment",
    "session_plural": "Appointments",
}


def lower(word: str) -> str:
    """For use mid-sentence: "Demo class" -> "demo class", but "DJ" stays "DJ"."""
    if len(word) > 1 and word[1].isupper():
        return word
    return word[:1].lower() + word[1:]


def capitalised(text: str) -> str:
    """Upper-case only the first letter ("a demo class" -> "A demo class")."""
    return text[:1].upper() + text[1:]


def with_article(word: str) -> str:
    """ "a coach", "an employee" (by spelling, which suits these everyday words)."""
    return f"{'an' if word[:1].lower() in 'aeiou' else 'a'} {lower(word)}"


@dataclass(frozen=True)
class Terms:
    staff: str = DEFAULTS["staff"]
    staff_plural: str = DEFAULTS["staff_plural"]
    client: str = DEFAULTS["client"]
    client_plural: str = DEFAULTS["client_plural"]
    session: str = DEFAULTS["session"]
    session_plural: str = DEFAULTS["session_plural"]

    @classmethod
    def of(cls, organization: Any | None) -> "Terms":
        if organization is None:
            return cls()
        return cls(**organization.terms)
