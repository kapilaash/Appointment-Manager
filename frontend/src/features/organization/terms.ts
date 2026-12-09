/**
 * An organisation's own words for its staff, its clients and a booking (Coach / Student /
 * Demo class, or Doctor / Patient / Consultation...). Screens use these instead of fixed words.
 */
export type Terms = {
  staff: string;
  staff_plural: string;
  client: string;
  client_plural: string;
  session: string;
  session_plural: string;
};

export const DEFAULT_TERMS: Terms = {
  staff: 'Coach',
  staff_plural: 'Coaches',
  client: 'Student',
  client_plural: 'Students',
  session: 'Appointment',
  session_plural: 'Appointments',
};

/** Mid-sentence form: "Demo class" -> "demo class"; "DJ" stays "DJ". */
export function lower(word: string) {
  return /^.[A-Z]/.test(word) ? word : word.charAt(0).toLowerCase() + word.slice(1);
}

function article(word: string) {
  return `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${lower(word)}`;
}

export type Words = ReturnType<typeof wordsFrom>;

/** Ready-to-use forms: w.Staff "Coach", w.staffs "coaches", w.aClient "a student", ... */
export function wordsFrom(terms?: Partial<Terms> | null) {
  const t = { ...DEFAULT_TERMS, ...(terms ?? {}) };
  return {
    Staff: t.staff,
    Staffs: t.staff_plural,
    staff: lower(t.staff),
    staffs: lower(t.staff_plural),
    aStaff: article(t.staff),
    Client: t.client,
    Clients: t.client_plural,
    client: lower(t.client),
    clients: lower(t.client_plural),
    aClient: article(t.client),
    Session: t.session,
    Sessions: t.session_plural,
    session: lower(t.session),
    sessions: lower(t.session_plural),
    aSession: article(t.session),
  };
}

/** Fill [[staff]], [[Clients]], [[aSession]] ... in a sentence with the organisation's words. */
export function say(text: string, w: Words) {
  return text.replace(/\[\[(\w+)\]\]/g, (token, key: string) => (key in w ? w[key as keyof Words] : token));
}
