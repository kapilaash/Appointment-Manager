import { useState } from 'react';
import { Trash2, Users } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import type { Student } from '../appointments/api';
import { useDeleteStudentMutation, useStudentsQuery } from './api';
import { useWords } from '../organization/useWords';

export function StudentsPage() {
  const w = useWords();
  const query = useStudentsQuery();
  const [deleteStudent, result] = useDeleteStudentMutation();
  const [selected, setSelected] = useState<Student | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function confirmDelete() {
    if (!selected) return;
    setError('');
    try {
      await deleteStudent(selected.id).unwrap();
      setNotice(`${w.Client} record deleted. Past bookings remain without their details.`);
      setSelected(null);
    } catch {
      setError(
        `This ${w.client} has an active or future ${w.session}. Cancel or reschedule it before deleting their data.`,
      );
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-heading">{w.Clients}</h2>
        <p className="mt-1 text-sm text-neutral-500">Contact details used to arrange {w.sessions}.</p>
      </div>
      <p className="rounded-lg border border-neutral-200 bg-surface p-4 text-sm leading-6 text-neutral-600">
        Deleting {w.aClient} removes their contact details. Past bookings stay in your records with identifying
        information removed; {w.clients} with active or future {w.sessions} must be handled first.
      </p>
      {notice && (
        <p role="status" className="rounded-lg bg-success-50 p-3 text-sm text-success-800">
          {notice}
        </p>
      )}
      {query.isError && (
        <p role="alert" className="rounded-lg bg-danger-50 p-4 text-sm text-danger-700">
          Could not load {w.client} records.
        </p>
      )}
      <Card className="overflow-hidden">
        {query.isLoading ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-14 animate-pulse rounded-lg bg-neutral-100" />
            ))}
          </div>
        ) : query.data?.length ? (
          <div className="divide-y divide-neutral-100">
            {query.data.map((student) => (
              <article
                key={student.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-700">
                    <Users size={18} />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-neutral-900">{student.name}</p>
                    <p className="break-all text-sm text-neutral-500">
                      {student.parent_name ? `${student.parent_name} · ` : ''}
                      {student.email}
                      {student.phone ? ` · ${student.phone}` : ''}
                    </p>
                    <p className="mt-0.5 break-words text-xs text-neutral-500">{student.timezone}</p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  className="text-xs text-danger-700"
                  disabled={result.isLoading}
                  onClick={() => {
                    setSelected(student);
                    setError('');
                  }}
                >
                  <Trash2 size={15} />
                  Delete {w.client}
                </Button>
              </article>
            ))}
          </div>
        ) : (
          <div className="px-6 py-14 text-center">
            <Users className="mx-auto text-neutral-500" />
            <p className="mt-3 font-medium">No {w.client} records yet</p>
            <p className="mt-1 text-sm text-neutral-500">
              {w.Client} records are created when {w.aSession} is booked.
            </p>
          </div>
        )}
      </Card>
      <Dialog
        open={Boolean(selected)}
        title={`Delete this ${w.client}?`}
        description={
          selected
            ? `Permanently delete ${selected.name}'s record and contact details? Past bookings stay in your records with their details removed. This cannot be undone.`
            : undefined
        }
        confirmLabel={`Delete ${w.client} data`}
        destructive
        busy={result.isLoading}
        onClose={() => setSelected(null)}
        onConfirm={() => void confirmDelete()}
      >
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        )}
      </Dialog>
    </div>
  );
}
