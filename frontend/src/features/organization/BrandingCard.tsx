import { useRef, useState } from 'react';
import { ImagePlus, Palette, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import {
  useRemoveLogoMutation,
  useUpdateBrandingMutation,
  useUploadLogoMutation,
  type OrganizationDetails,
} from './api';
import { brandStyle, whiteTextReadable } from './branding';

const PRESETS = ['#4f46e5', '#0f766e', '#b91c1c', '#c2410c', '#15803d', '#1d4ed8', '#7e22ce', '#0f172a'];

/** Resize to at most 256 px and re-encode, so uploads are small and never carry odd formats. */
async function resizedDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

/** Admins brand their public booking pages with a logo and a colour. */
export function BrandingCard({ organization }: { organization: OrganizationDetails }) {
  const branding = organization.branding;
  const [color, setColor] = useState(branding?.brand_color ?? '#4f46e5');
  const [saveColor, colorResult] = useUpdateBrandingMutation();
  const [uploadLogo, uploadResult] = useUploadLogoMutation();
  const [removeLogo] = useRemoveLogoMutation();
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const { notify } = useToast();

  async function run(action: Promise<unknown>, done: string) {
    setError('');
    try {
      await action;
      notify(done);
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'That didn’t work. Try again.');
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-heading">Your booking page’s look</h3>
          <p className="mt-1 text-sm text-neutral-500">
            Add your logo and colour so clients recognise you on your booking and status pages.
          </p>
        </div>
        <Palette size={20} className="shrink-0 text-neutral-400" aria-hidden="true" />
      </div>

      <div className="mt-5 grid gap-6 sm:grid-cols-2">
        <div>
          <p className="text-sm font-medium text-neutral-700">Logo</p>
          <div className="mt-2 flex items-center gap-3">
            <span className="grid h-16 w-16 place-items-center overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50">
              {branding?.logo_url ? (
                <img
                  src={branding.logo_url}
                  alt={`${organization.name} logo`}
                  className="h-full w-full object-contain"
                />
              ) : (
                <ImagePlus size={20} className="text-neutral-400" aria-hidden="true" />
              )}
            </span>
            <div className="flex flex-col gap-1.5">
              <Button variant="secondary" disabled={uploadResult.isLoading} onClick={() => fileInput.current?.click()}>
                {branding?.logo_url ? 'Change logo' : 'Upload logo'}
              </Button>
              {branding?.logo_url && (
                <button
                  type="button"
                  onClick={() => void run(removeLogo().unwrap(), 'Logo removed.')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-danger-700 underline underline-offset-2"
                >
                  <Trash2 size={12} aria-hidden="true" />
                  Remove
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              aria-label="Choose a logo image"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                void resizedDataUrl(file)
                  .then((data_url) => run(uploadLogo({ data_url }).unwrap(), 'Logo saved.'))
                  .catch(() => setError('That image couldn’t be read. Try a PNG or JPEG.'));
              }}
            />
          </div>
          <p className="mt-2 text-xs text-neutral-500">PNG, JPEG or WebP. A square image works best.</p>
        </div>

        <div>
          <p className="text-sm font-medium text-neutral-700">Colour</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-label={`Use colour ${preset}`}
                aria-pressed={color === preset}
                onClick={() => setColor(preset)}
                className={`h-8 w-8 rounded-full ring-offset-2 transition ${color === preset ? 'ring-2 ring-neutral-800' : ''}`}
                style={{ backgroundColor: preset }}
              />
            ))}
            <label className="inline-flex items-center gap-2 text-xs text-neutral-600">
              <input
                type="color"
                value={color}
                onChange={(event) => setColor(event.target.value)}
                className="h-8 w-10 cursor-pointer rounded border border-neutral-300"
              />
              Custom
            </label>
          </div>
          <div style={brandStyle(color)} className="mt-3 flex items-center gap-2">
            <span className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-on-accent">Book a time</span>
            <span className="rounded-lg bg-accent-50 px-3 py-2 text-xs font-semibold text-accent-800">Selected</span>
          </div>
          {!whiteTextReadable(color) && (
            <p className="mt-2 text-xs text-neutral-500">
              Light colour: buttons will use dark text so they stay readable.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button
              disabled={colorResult.isLoading || color === branding?.brand_color}
              onClick={() => void run(saveColor({ brand_color: color }).unwrap(), 'Colour saved.')}
            >
              Save colour
            </Button>
            {branding?.brand_color && (
              <Button
                variant="ghost"
                onClick={() => void run(saveColor({ brand_color: null }).unwrap(), 'Back to the default colour.')}
              >
                Use default
              </Button>
            )}
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
    </Card>
  );
}
