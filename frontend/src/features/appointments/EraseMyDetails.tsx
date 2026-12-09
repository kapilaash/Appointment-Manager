import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Dialog } from '../../components/ui/Dialog';
import { apiErrorDetail } from '../../lib/apiError';
import { useEraseMyDetailsMutation } from './api';

/** A client deletes their own personal details from their private status link (a data right). */
export function EraseMyDetails({
  token,
  organization,
  onErased,
}: {
  token: string;
  organization: string;
  onErased: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [erase, result] = useEraseMyDetailsMutation();
  const [error, setError] = useState('');

  return (
    <div className="mt-6 border-t border-neutral-100 pt-5 text-left">
      <h3 className="text-sm font-semibold text-neutral-800">Your details</h3>
      <p className="mt-1 text-xs leading-5 text-neutral-500">
        You can delete your name, contact details and answers from {organization}’s records. The booking time stays as
        an anonymous record, and this link stops working.
      </p>
      <button
        type="button"
        onClick={() => {
          setError('');
          setOpen(true);
        }}
        className="mt-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-danger-700 underline underline-offset-4 hover:bg-danger-50"
      >
        <Trash2 size={14} aria-hidden="true" />
        Delete my details
      </button>
      <Dialog
        open={open}
        title="Delete your details?"
        description={`Your name, phone number, email and answers will be removed from ${organization}’s records. This can’t be undone.`}
        confirmLabel="Delete my details"
        destructive
        busy={result.isLoading}
        onClose={() => setOpen(false)}
        onConfirm={() =>
          void erase(token)
            .unwrap()
            .then(() => {
              setOpen(false);
              onErased();
            })
            .catch((failure: unknown) =>
              setError(
                apiErrorDetail(failure) ??
                  'Your details couldn’t be deleted right now. Please try again, or contact the organisation.',
              ),
            )
        }
      >
        {error && (
          <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
            {error}
          </p>
        )}
      </Dialog>
    </div>
  );
}
