/* eslint-disable react-refresh/only-export-components */
import { lazy, Suspense, type ReactNode } from 'react';
import { useEffect } from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation, useRouteError } from 'react-router-dom';
import { App } from '../../components/layout/App';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { useMeQuery } from '../../features/auth/api';
import { isChunkLoadError, reloadForNewRelease } from '../../observability/chunkRecovery';
import { reportError } from '../../observability/errorReporting';

const DashboardPage = lazy(() =>
  import('../../features/dashboard/DashboardPage').then((module) => ({ default: module.DashboardPage })),
);
const BookingPage = lazy(() =>
  import('../../features/appointments/BookingPage').then((module) => ({ default: module.BookingPage })),
);
const PublicBookingPage = lazy(() =>
  import('../../features/appointments/PublicBookingPage').then((module) => ({ default: module.PublicBookingPage })),
);
const BookingStatusPage = lazy(() =>
  import('../../features/appointments/BookingStatusPage').then((module) => ({ default: module.BookingStatusPage })),
);
const CalendarPage = lazy(() =>
  import('../../features/appointments/CalendarPage').then((module) => ({ default: module.CalendarPage })),
);
const AppointmentsPage = lazy(() =>
  import('../../features/appointments/AppointmentsPage').then((module) => ({ default: module.AppointmentsPage })),
);
const AvailabilityPage = lazy(() =>
  import('../../features/availability/AvailabilityPage').then((module) => ({ default: module.AvailabilityPage })),
);
const InstructorsPage = lazy(() =>
  import('../../features/instructors/InstructorsPage').then((module) => ({ default: module.InstructorsPage })),
);
const SettingsPage = lazy(() =>
  import('../../features/dashboard/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const StudentsPage = lazy(() =>
  import('../../features/students/StudentsPage').then((module) => ({ default: module.StudentsPage })),
);
const CoachAdminPage = lazy(() =>
  import('../../features/coaches/CoachAdminPage').then((module) => ({ default: module.CoachAdminPage })),
);
const CoachRegistrationPage = lazy(() =>
  import('../../features/coaches/CoachRegistrationPage').then((module) => ({ default: module.CoachRegistrationPage })),
);
const ResetPasswordPage = lazy(() =>
  import('../../features/auth/ResetPasswordPage').then((module) => ({ default: module.ResetPasswordPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('../../features/auth/ForgotPasswordPage').then((module) => ({ default: module.ForgotPasswordPage })),
);
const ProfilePage = lazy(() =>
  import('../../features/auth/ProfilePage').then((module) => ({ default: module.ProfilePage })),
);
const TeamAvailabilityPage = lazy(() =>
  import('../../features/availability/TeamAvailabilityPage').then((module) => ({
    default: module.TeamAvailabilityPage,
  })),
);
const RequestsPage = lazy(() =>
  import('../../features/requests/RequestsPage').then((module) => ({ default: module.RequestsPage })),
);
const RegisterPage = lazy(() =>
  import('../../features/auth/RegisterPage').then((module) => ({ default: module.RegisterPage })),
);
const OrganizationPage = lazy(() =>
  import('../../features/organization/OrganizationPage').then((module) => ({ default: module.OrganizationPage })),
);
const LegalPage = lazy(() =>
  import('../../features/legal/LegalPage').then((module) => ({ default: module.LegalPage })),
);
const FieldsPage = lazy(() =>
  import('../../features/fields/FieldsPage').then((module) => ({ default: module.FieldsPage })),
);
const OwnerConsolePage = lazy(() =>
  import('../../features/owner/OwnerConsolePage').then((module) => ({ default: module.OwnerConsolePage })),
);
const HelpPage = lazy(() => import('../../features/help/HelpPage').then((module) => ({ default: module.HelpPage })));

// This helper belongs beside the router so all lazy pages share the same loading state.
function RouteBoundary({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div role="status" aria-label="Loading page">
          <PageSkeleton />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

/** Redirect an old address, keeping the #token fragment that carries one-time links. */
function LegacyRedirect({ to }: { to: string }) {
  const location = useLocation();
  return <Navigate to={{ pathname: to, hash: location.hash }} replace />;
}

function Home() {
  const { data } = useMeQuery();
  return data ? <DashboardPage user={data} /> : <Navigate to="/" replace />;
}

function AdminOnlyRoutes() {
  const auth = useMeQuery();
  if (auth.isLoading)
    return (
      <div role="status" aria-label="Loading page">
        <PageSkeleton />
      </div>
    );
  return auth.data?.role === 'admin' ? <Outlet /> : <Navigate to="/" replace />;
}

function RouteErrorPage() {
  const error = useRouteError();
  const newRelease = isChunkLoadError(error);
  useEffect(() => {
    // A missing code chunk means a new release went out; reload once to pick it up.
    if (newRelease && reloadForNewRelease()) return;
    reportError(error);
  }, [error, newRelease]);

  return (
    <main role="alert" className="grid min-h-screen place-items-center p-6 text-center">
      <div>
        <h1 className="text-xl font-semibold">
          {newRelease ? 'A new version is available' : 'This page could not load'}
        </h1>
        <p className="mt-2 text-sm text-neutral-500">
          {newRelease
            ? 'Reload to continue with the latest version.'
            : 'Try reloading. The error has been recorded for support.'}
        </p>
        <button className="mt-4 rounded-lg border px-4 py-2" onClick={() => window.location.reload()}>
          Reload page
        </button>
      </div>
    </main>
  );
}

export const router = createBrowserRouter([
  {
    path: '/book-demo',
    element: (
      <RouteBoundary>
        <PublicBookingPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/privacy',
    element: (
      <RouteBoundary>
        <LegalPage kind="privacy" />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/terms',
    element: (
      <RouteBoundary>
        <LegalPage kind="terms" />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/register',
    element: (
      <RouteBoundary>
        <RegisterPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    // An organisation's public booking page, e.g. /thirumal-chess-academy/book
    path: '/:slug/book',
    element: (
      <RouteBoundary>
        <PublicBookingPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/booking-status',
    element: (
      <RouteBoundary>
        <BookingStatusPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/register/coach',
    element: (
      <RouteBoundary>
        <CoachRegistrationPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/reset-password',
    element: (
      <RouteBoundary>
        <ResetPasswordPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/forgot-password',
    element: (
      <RouteBoundary>
        <ForgotPasswordPage />
      </RouteBoundary>
    ),
    errorElement: <RouteErrorPage />,
  },
  // Links in emails sent before these pages served every role keep working.
  { path: '/reset/coach', element: <LegacyRedirect to="/reset-password" /> },
  { path: '/forgot/coach', element: <LegacyRedirect to="/forgot-password" /> },
  {
    path: '/',
    element: <App />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        index: true,
        element: (
          <RouteBoundary>
            <Home />
          </RouteBoundary>
        ),
      },
      {
        path: 'calendar',
        element: (
          <RouteBoundary>
            <CalendarPage />
          </RouteBoundary>
        ),
      },
      {
        path: 'appointments',
        element: (
          <RouteBoundary>
            <AppointmentsPage />
          </RouteBoundary>
        ),
      },
      {
        path: 'availability',
        element: (
          <RouteBoundary>
            <AvailabilityPage />
          </RouteBoundary>
        ),
      },
      {
        path: 'profile',
        element: (
          <RouteBoundary>
            <ProfilePage />
          </RouteBoundary>
        ),
      },
      {
        path: 'settings',
        element: (
          <RouteBoundary>
            <SettingsPage />
          </RouteBoundary>
        ),
      },
      {
        path: 'help',
        element: (
          <RouteBoundary>
            <HelpPage />
          </RouteBoundary>
        ),
      },
      {
        // The platform owner's console (the layout redirects everyone else away).
        path: 'owner/*',
        element: (
          <RouteBoundary>
            <OwnerConsolePage />
          </RouteBoundary>
        ),
      },
      {
        path: 'my-requests',
        element: (
          <RouteBoundary>
            <RequestsPage />
          </RouteBoundary>
        ),
      },
      {
        element: <AdminOnlyRoutes />,
        children: [
          {
            path: 'organization',
            element: (
              <RouteBoundary>
                <OrganizationPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'fields',
            element: (
              <RouteBoundary>
                <FieldsPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'book',
            element: (
              <RouteBoundary>
                <BookingPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'requests',
            element: (
              <RouteBoundary>
                <RequestsPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'team',
            element: (
              <RouteBoundary>
                <TeamAvailabilityPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'instructors',
            element: (
              <RouteBoundary>
                <InstructorsPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'coaches',
            element: (
              <RouteBoundary>
                <CoachAdminPage />
              </RouteBoundary>
            ),
          },
          {
            path: 'students',
            element: (
              <RouteBoundary>
                <StudentsPage />
              </RouteBoundary>
            ),
          },
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);
