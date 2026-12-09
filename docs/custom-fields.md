# Fields & matching

Each organisation defines its own fields. A chess academy asks for a FIDE rating and level;
a school for a subject and grade. No code is written for any one kind of organisation.

## What admins can set up (Admin → Fields & matching)

| Setting | Meaning |
|---|---|
| Name, help text | What people see |
| Type of answer | Short text, long text, number, date, yes/no, one choice, several choices. Fixed once created. |
| Who answers | Clients when they book, coaches (their skills), or both |
| Clients must answer | Required on the public booking page |
| Coaches can fill this in themselves | Off = only admins set it (e.g. the rating range a coach may teach) |
| Ask new coaches when they join | Shown on the invitation page (only for coach-editable fields) |
| Matching | How a client's answer is compared with a coach's value. Fixed once created. |

Matching rules:

| Rule | Field type | Coach gives | Client gives | Matches when |
|---|---|---|---|---|
| Within range | number | from / to (either may be empty) | a number | inside the range |
| Up to the coach's limit | number | a number | a number | client ≤ coach |
| At least the coach's minimum | number | a number | a number | client ≥ coach |
| Coach offers what the client picks | choice(s) | several options | one or several | coach has all of them |
| Coach offers at least one of them | choice(s) | several options | one or several | they share at least one |
| Information only | any | — | — | always (no filtering) |

A question the client skipped, or a skill a coach hasn't filled in yet, doesn't restrict that
coach. So adding a new field never hides every coach at once; the field list shows how many
coaches have filled it in.

## Booking

- **Public booking page:** the organisation's client questions come first; the coach list shows
  only coaches who match. Required questions must be answered. The server checks everything
  again, and a client can never book a coach who doesn't match.
- **Admin booking:** every coach is listed; ones that don't match are marked. Choosing one shows
  why, and the admin must give a reason to book anyway. The reason, who gave it and what didn't
  match are saved on the booking (`appointments.match_override`).
- The client's answers are saved on the booking with their labels (`appointments.custom_answers`),
  so later edits to the questions don't change history. Appointments and the calendar show them.

## Data rules

- Fields are organisation-owned (row-level security, like every other organisation table).
- Removing a field archives it: old answers stay readable and it can be restored.
- Choice options have permanent ids: renaming an option keeps old answers correct; removing one
  archives it.
- Answers are validated on the server against the field definitions (types, limits, options).
- Up to 30 active fields per organisation.
- The builder reminds admins not to ask for sensitive data (health, ID numbers, religion, caste).
  Answers are visible to the organisation's admins and the booked coach only.

## Starter templates

Chess academy (FIDE rating range, level, languages), School or tuition centre (subject, grade,
board), Music school (instrument, level, age), Sports or fitness (activity, age). Applying a
template adds only the fields the organisation doesn't have yet.

## Code

- Backend: `backend/app/custom_fields/` (`logic.py` pure rules, `service.py`, `routes.py`,
  `templates.py`), migration `0016_custom_fields`, tests `tests/test_custom_fields.py`.
- Frontend: `frontend/src/features/fields/` (builder, inputs, skills editor), booking integration
  in `features/appointments/BookingPage.tsx`, e2e `e2e/fields.spec.ts`.

## Not done yet (ideas)

- Google sign-in when joining from an invitation skips the sign-up questions (the coach or an
  admin fills them in afterwards on the profile / Team page).
- Filtering appointment lists or Insights by answers.
