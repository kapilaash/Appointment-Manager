"""Starter fields, so a new organisation doesn't begin with an empty page.

Applying a template only adds fields whose key the organisation doesn't have yet; admins can
change or archive anything afterwards. No template asks for sensitive data.
"""

from typing import Any

Template = dict[str, Any]


def _choices(*labels: str) -> list[dict[str, Any]]:
    return [
        {"id": f"o{index}", "label": label, "archived": False}
        for index, label in enumerate(labels, 1)
    ]


TEMPLATES: dict[str, Template] = {
    "chess": {
        "name": "Chess academy",
        "description": "Rating range and level each coach teaches.",
        "fields": [
            {
                "key": "fide_rating",
                "label": "FIDE rating",
                "help_text": "Leave empty if the player has no rating yet.",
                "field_type": "number",
                "min_value": 0,
                "max_value": 3000,
                "match_rule": "range",
            },
            {
                "key": "level",
                "label": "Level",
                "field_type": "choice",
                "options": _choices("Beginner", "Intermediate", "Advanced", "Tournament player"),
                "match_rule": "includes",
                "client_required": True,
            },
            {
                "key": "language",
                "label": "Languages",
                "field_type": "multi_choice",
                "options": _choices("English", "Tamil", "Hindi", "Telugu", "Malayalam", "Kannada"),
                "match_rule": "overlaps",
            },
        ],
    },
    "school": {
        "name": "School or tuition centre",
        "description": "Subjects, grades and boards each teacher covers.",
        "fields": [
            {
                "key": "subject",
                "label": "Subject",
                "field_type": "choice",
                "options": _choices(
                    "Mathematics", "Science", "English", "Social studies", "Computer science"
                ),
                "match_rule": "includes",
                "client_required": True,
            },
            {
                "key": "grade",
                "label": "Grade",
                "field_type": "number",
                "min_value": 1,
                "max_value": 12,
                "match_rule": "range",
                "client_required": True,
            },
            {
                "key": "board",
                "label": "Board",
                "field_type": "choice",
                "options": _choices("CBSE", "ICSE", "State board", "IB / IGCSE"),
                "match_rule": "includes",
            },
        ],
    },
    "music": {
        "name": "Music school",
        "description": "Instruments, levels and student ages each teacher takes.",
        "fields": [
            {
                "key": "instrument",
                "label": "Instrument",
                "field_type": "choice",
                "options": _choices(
                    "Keyboard / piano",
                    "Guitar",
                    "Violin",
                    "Carnatic vocal",
                    "Hindustani vocal",
                    "Drums",
                ),
                "match_rule": "includes",
                "client_required": True,
            },
            {
                "key": "level",
                "label": "Level",
                "field_type": "choice",
                "options": _choices("Beginner", "Intermediate", "Advanced"),
                "match_rule": "includes",
            },
            {
                "key": "age",
                "label": "Student's age",
                "field_type": "number",
                "min_value": 3,
                "max_value": 100,
                "match_rule": "range",
            },
        ],
    },
    "fitness": {
        "name": "Sports or fitness",
        "description": "Activities and age groups each coach trains.",
        "fields": [
            {
                "key": "activity",
                "label": "Activity",
                "field_type": "choice",
                "options": _choices(
                    "Yoga", "Strength training", "Swimming", "Badminton", "Football"
                ),
                "match_rule": "includes",
                "client_required": True,
            },
            {
                "key": "age",
                "label": "Age",
                "field_type": "number",
                "min_value": 3,
                "max_value": 100,
                "match_rule": "range",
            },
        ],
    },
}


def template_fields(code: str) -> list[Template]:
    """Complete field definitions (defaults filled in) for one template."""
    fields = []
    for field in TEMPLATES[code]["fields"]:
        matching = field.get("match_rule", "none") != "none"
        fields.append(
            {
                "help_text": None,
                "options": [],
                "min_value": None,
                "max_value": None,
                "ask_coaches": matching,
                "ask_clients": True,
                "client_required": False,
                "coach_required": False,
                "coach_editable": False,
                "ask_on_signup": False,
                "match_rule": "none",
                **field,
            }
        )
    return fields
