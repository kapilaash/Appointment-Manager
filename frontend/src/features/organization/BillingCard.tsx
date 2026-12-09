import { useState } from 'react';
import { CreditCard, Send } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { apiErrorDetail } from '../../lib/apiError';
import {
  formatPrice,
  useBillingQuery,
  useCancelSubscriptionMutation,
  useRequestUpgradeMutation,
  useStartSubscriptionMutation,
  useVerifyPaymentMutation,
  type OrganizationDetails,
  type Plan,
} from './api';
import { PRODUCT_NAME } from '../../lib/brand';
import { useWords } from '../organization/useWords';

type RazorpayResponse = { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string };
type RazorpayCheckout = { open: () => void; on: (event: string, handler: () => void) => void };
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckout;
  }
}

const CHECKOUT_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

/** Razorpay's checkout script, loaded only when someone actually upgrades. */
function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CHECKOUT_SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('checkout script failed'));
    document.head.append(script);
  });
}

const PAID = new Set(['authenticated', 'active', 'cancelling']);

export function BillingCard({ organization }: { organization: OrganizationDetails }) {
  const w = useWords();
  const billing = useBillingQuery();
  const [start, startResult] = useStartSubscriptionMutation();
  const [verify] = useVerifyPaymentMutation();
  const [cancel, cancelResult] = useCancelSubscriptionMutation();
  const [requestUpgrade, requestResult] = useRequestUpgradeMutation();
  const { notify } = useToast();
  const [error, setError] = useState('');
  const data = billing.data;
  const subscribed = PAID.has(organization.subscription_status ?? '');
  const upgrades = (data?.plans ?? []).filter((plan) => plan.price_minor > 0 && plan.id !== organization.plan.id);

  async function upgrade(plan: Plan) {
    setError('');
    if (!data?.online_payment || !plan.online_payment) {
      try {
        const result = await requestUpgrade({ plan_code: plan.code }).unwrap();
        notify(result.message);
      } catch (failure) {
        setError(apiErrorDetail(failure) ?? 'The request could not be sent.');
      }
      return;
    }
    try {
      const checkout = await start({ plan_code: plan.code }).unwrap();
      await loadCheckout();
      if (!window.Razorpay) throw new Error('checkout unavailable');
      const razorpay = new window.Razorpay({
        key: checkout.key_id,
        subscription_id: checkout.subscription_id,
        name: PRODUCT_NAME,
        description: `${checkout.plan_name} plan for ${checkout.organization_name}`,
        prefill: checkout.prefill,
        theme: { color: '#4f46e5' },
        handler: (response: RazorpayResponse) => {
          void verify(response)
            .unwrap()
            .then(() => notify(`Welcome to ${checkout.plan_name}! Your new seats are ready.`))
            .catch((failure: unknown) =>
              setError(
                apiErrorDetail(failure) ??
                  'Payment received but not confirmed yet. It will update automatically shortly.',
              ),
            );
        },
      });
      razorpay.on('payment.failed', () => setError('The payment didn’t go through. You haven’t been charged.'));
      razorpay.open();
    } catch (failure) {
      setError(apiErrorDetail(failure) ?? 'The payment window couldn’t open. Check your connection and try again.');
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-heading">Plan</h3>
          <p className="mt-1 text-sm text-neutral-500">
            You’re on <strong>{organization.plan.name}</strong> ({formatPrice(organization.plan)}):{' '}
            {organization.plan.max_admins} admin{organization.plan.max_admins === 1 ? '' : 's'} and{' '}
            {organization.plan.max_coaches} {w.staffs}.
          </p>
        </div>
        <CreditCard size={20} className="shrink-0 text-neutral-400" aria-hidden="true" />
      </div>

      {subscribed && (
        <div className="mt-4 flex flex-col gap-3 rounded-lg bg-success-50 p-3 text-sm text-success-900 sm:flex-row sm:items-center sm:justify-between">
          <span>
            {organization.subscription_status === 'cancelling' ? 'Ends' : 'Renews'}
            {organization.current_period_end
              ? ` on ${new Date(organization.current_period_end).toLocaleDateString()}`
              : ' at the end of the paid period'}
            . Payments are handled securely by Razorpay.
          </span>
          {organization.subscription_status !== 'cancelling' && (
            <Button variant="secondary" disabled={cancelResult.isLoading} onClick={() => void cancel()}>
              Cancel renewal
            </Button>
          )}
        </div>
      )}

      {upgrades.length > 0 && (
        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {upgrades.map((plan) => (
            <li key={plan.id} className="rounded-xl border border-accent-200 bg-accent-50/50 p-4">
              <p className="font-semibold text-heading">{plan.name}</p>
              <p className="text-sm text-accent-800">{formatPrice(plan)}</p>
              <p className="mt-1 text-sm text-neutral-600">
                Up to {plan.max_admins} admins and {plan.max_coaches} {w.staffs}.
              </p>
              <Button
                className="mt-3 w-full"
                disabled={startResult.isLoading || requestResult.isLoading}
                onClick={() => void upgrade(plan)}
              >
                {data?.online_payment && plan.online_payment ? (
                  <>
                    <CreditCard size={15} aria-hidden="true" />
                    Upgrade
                  </>
                ) : (
                  <>
                    <Send size={15} aria-hidden="true" />
                    Request this plan
                  </>
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {error}
        </p>
      )}
    </Card>
  );
}
