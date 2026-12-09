import { Download, ShieldCheck } from 'lucide-react';
import { Card } from '../../components/ui/Card';
import { useWords } from './useWords';

const exportUrl = `${import.meta.env.VITE_API_URL || '/api/v1'}/organization/export`;

/** Data portability: admins can download everything their organisation has stored. */
export function DataCard() {
  const w = useWords();
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-heading">Your data</h3>
          <p className="mt-1 text-sm text-neutral-500">
            Download everything your organisation has stored: team, clients, bookings, answers and settings, as
            spreadsheets. It contains personal details, so keep the file safe and delete it when you no longer need it.
          </p>
        </div>
        <ShieldCheck size={20} className="shrink-0 text-neutral-400" aria-hidden="true" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <a
          href={exportUrl}
          download
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-neutral-300 bg-surface px-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <Download size={15} aria-hidden="true" />
          Download all data (.zip)
        </a>
        <span className="text-xs text-neutral-500">
          To remove one person’s details, use Delete on the {w.Clients} page. Every download is recorded.
        </span>
      </div>
    </Card>
  );
}
