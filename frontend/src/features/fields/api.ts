import { api } from '../../app/store/api';

export type FieldType = 'text' | 'long_text' | 'number' | 'date' | 'boolean' | 'choice' | 'multi_choice';
export type MatchRule = 'none' | 'range' | 'at_most' | 'at_least' | 'includes' | 'overlaps';
export type FieldOption = { id: string; label: string; archived?: boolean };

/** A question as the person answering it sees it (clients, or coaches at sign-up). */
export type Question = {
  id: string;
  label: string;
  help_text: string | null;
  field_type: FieldType;
  match_rule: MatchRule;
  options: FieldOption[];
  min_value: number | null;
  max_value: number | null;
  required: boolean;
};

export type CustomField = Omit<Question, 'required'> & {
  key: string;
  ask_coaches: boolean;
  ask_clients: boolean;
  coach_required: boolean;
  client_required: boolean;
  coach_editable: boolean;
  ask_on_signup: boolean;
  position: number;
  archived: boolean;
  coaches_filled?: number;
  /** Someone has answered it: it can be archived, not deleted. */
  in_use?: boolean;
};

export type FieldDraft = {
  label: string;
  help_text: string | null;
  field_type: FieldType;
  match_rule: MatchRule;
  options: FieldOption[];
  min_value: number | null;
  max_value: number | null;
  ask_coaches: boolean;
  ask_clients: boolean;
  coach_required: boolean;
  client_required: boolean;
  coach_editable: boolean;
  ask_on_signup: boolean;
};

export type FieldTemplate = { code: string; name: string; description: string; fields: string[] };
export type Answers = Record<string, unknown>;

export type Skills = {
  coach_id: string;
  fields: CustomField[];
  values: Answers;
  display: Record<string, string>;
  editable: string[];
};

export type Mismatch = { field_id: string; label: string; reason: string };
export type CoachMatch = {
  id: string;
  display_name: string;
  timezone: string;
  matches: boolean;
  mismatches: Mismatch[];
  unfilled: string[];
};
export type StoredAnswer = { field_id: string; key: string; label: string; value: unknown; display: string };
export type MatchOverride = {
  reason: string;
  by: string | null;
  by_name: string | null;
  at: string;
  mismatches: Mismatch[];
};

export const fieldsApi = api.injectEndpoints({
  endpoints: (build) => ({
    customFields: build.query<CustomField[], { includeArchived?: boolean } | void>({
      query: (args) => ({
        url: '/custom-fields',
        params: args?.includeArchived ? { include_archived: true } : {},
      }),
      providesTags: ['CustomFields'],
    }),
    createField: build.mutation<CustomField, FieldDraft>({
      query: (body) => ({ url: '/custom-fields', method: 'POST', body }),
      invalidatesTags: ['CustomFields', 'Skills'],
    }),
    updateField: build.mutation<CustomField, { id: string } & Partial<Omit<FieldDraft, 'field_type' | 'match_rule'>>>({
      query: ({ id, ...body }) => ({ url: `/custom-fields/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['CustomFields', 'Skills'],
    }),
    archiveField: build.mutation<CustomField, { id: string; restore?: boolean }>({
      query: ({ id, restore }) => ({ url: `/custom-fields/${id}/${restore ? 'restore' : 'archive'}`, method: 'POST' }),
      invalidatesTags: ['CustomFields', 'Skills'],
    }),
    reorderFields: build.mutation<CustomField[], string[]>({
      query: (ids) => ({ url: '/custom-fields/order', method: 'PUT', body: { ids } }),
      invalidatesTags: ['CustomFields'],
    }),
    fieldTemplates: build.query<FieldTemplate[], void>({ query: () => '/custom-fields/templates' }),
    deleteField: build.mutation<void, string>({
      query: (id) => ({ url: `/custom-fields/${id}`, method: 'DELETE' }),
      invalidatesTags: ['CustomFields'],
    }),
    applyTemplate: build.mutation<{ added: number; restored: number; fields: CustomField[] }, string>({
      query: (code) => ({ url: `/custom-fields/templates/${code}`, method: 'POST' }),
      invalidatesTags: ['CustomFields', 'Skills'],
    }),
    coachSkills: build.query<Skills, string>({
      query: (coachId) => `/instructors/${coachId}/custom-values`,
      providesTags: (_result, _error, coachId) => [{ type: 'Skills', id: coachId }, 'Skills'],
    }),
    saveCoachSkills: build.mutation<Skills, { coachId: string; values: Answers }>({
      query: ({ coachId, values }) => ({
        url: `/instructors/${coachId}/custom-values`,
        method: 'PUT',
        body: { values },
      }),
      invalidatesTags: ['Skills', 'CustomFields'],
    }),
    bookingForm: build.query<{ fields: Question[] }, string | undefined>({
      query: (organization) => ({ url: '/public/booking-form', params: organization ? { organization } : {} }),
      providesTags: ['CustomFields'],
    }),
    publicMatching: build.query<
      { id: string; display_name: string; timezone: string }[],
      { organization?: string | undefined; answers: Answers }
    >({
      query: ({ organization, answers }) => ({
        url: '/public/instructors/matching',
        method: 'POST',
        params: organization ? { organization } : {},
        body: { answers },
      }),
    }),
    staffMatching: build.query<{ has_matching_fields: boolean; coaches: CoachMatch[] }, Answers>({
      query: (answers) => ({ url: '/instructors/matching', method: 'POST', body: { answers } }),
      providesTags: ['Skills', 'CustomFields'],
    }),
  }),
});

export const {
  useCustomFieldsQuery,
  useCreateFieldMutation,
  useUpdateFieldMutation,
  useArchiveFieldMutation,
  useReorderFieldsMutation,
  useDeleteFieldMutation,
  useFieldTemplatesQuery,
  useApplyTemplateMutation,
  useCoachSkillsQuery,
  useSaveCoachSkillsMutation,
  useBookingFormQuery,
  usePublicMatchingQuery,
  useStaffMatchingQuery,
} = fieldsApi;
