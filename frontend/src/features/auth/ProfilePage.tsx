import { useState, type FormEvent } from 'react';
import { getCountryCode } from '@vvo/tzdb';
import { useGetProfileQuery, useUpdateProfileMutation } from './profileApi';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { TimeZoneSelect } from '../../components/ui/TimeZoneSelect';
import { NotificationSettings } from '../notifications/NotificationSettings';
import { SkillsEditor } from '../fields/SkillsEditor';
import { GoogleCalendarCard } from '../calendar/GoogleCalendarCard';
import { SecuritySettings } from './SecuritySettings';
import { useWords } from '../organization/useWords';

export function ProfilePage() {
  const w = useWords();
  const profile = useGetProfileQuery();
  const [update, result] = useUpdateProfileMutation();
  const [fullName, setFullName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  const [countryCode, setCountryCode] = useState('');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  // Copy the saved profile into the form whenever a new copy arrives from the server.
  const [loadedProfile, setLoadedProfile] = useState(profile.data);
  if (profile.data && profile.data !== loadedProfile) {
    setLoadedProfile(profile.data);
    setFullName(profile.data.full_name);
    setDisplayName(profile.data.display_name);
    setTimezone(profile.data.timezone);
    setCountryCode(profile.data.country_code ?? getCountryCode(profile.data.timezone) ?? '');
    setMeetingUrl(profile.data.meeting_url ?? '');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setSavedMessage('');
    try {
      const result = await update({
        full_name: fullName,
        display_name: displayName,
        timezone,
        ...(profile.data?.role === 'instructor'
          ? { country_code: countryCode, meeting_url: meetingUrl.trim() || null }
          : {}),
      }).unwrap();
      setSavedMessage(
        result.pending_request_id
          ? 'Profile saved. Your new country and time zone were sent to an administrator for approval and apply once approved.'
          : 'Profile saved.',
      );
    } catch {
      /* The mutation error state is displayed inline. */
    }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header>
        <h2 className="text-2xl font-semibold text-heading">My profile</h2>
        <p className="mt-1 text-sm text-neutral-600">Manage your name and local time zone.</p>
      </header>
      <Card className="p-6">
        {profile.isLoading ? (
          <p>Loading profile…</p>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <label className="block text-sm font-medium">
              Account email
              <input
                readOnly
                value={profile.data?.email ?? ''}
                className="mt-1 block w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-neutral-500"
              />
            </label>
            <label className="block text-sm font-medium">
              Full name
              <input
                required
                maxLength={150}
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                className="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2.5"
              />
            </label>
            {profile.data?.role === 'instructor' && (
              <>
                <label className="block text-sm font-medium">
                  Name shown to families
                  <input
                    required
                    maxLength={150}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    className="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2.5"
                  />
                </label>
                <TimeZoneSelect
                  required
                  countryCode={countryCode}
                  timezone={timezone}
                  onCountryCodeChange={setCountryCode}
                  onTimezoneChange={setTimezone}
                  countryLabel="Country where you live"
                  timezoneLabel="Your time zone"
                />
                <span className="block text-xs font-normal text-neutral-500">
                  Availability hours are interpreted in this time zone.
                </span>
                <label className="block text-sm font-medium">
                  Default meeting link (optional)
                  <input
                    type="url"
                    maxLength={2048}
                    value={meetingUrl}
                    onChange={(event) => setMeetingUrl(event.target.value)}
                    placeholder="https://meet.google.com/..."
                    className="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2.5"
                  />
                  <span className="mt-1 block text-xs font-normal text-neutral-500">
                    This link is added to {w.sessions} booked with you. You can still use a one-time link for a specific{' '}
                    {w.session}.
                  </span>
                </label>
              </>
            )}
            {savedMessage && (
              <p role="status" className="text-sm text-success-700">
                {savedMessage}
              </p>
            )}
            {(profile.isError || result.isError) && (
              <p role="alert" className="text-sm text-danger-700">
                Profile could not be saved. Check the time zone and use a valid HTTPS meeting link.
              </p>
            )}
            <Button type="submit" className="w-full sm:w-auto" disabled={result.isLoading}>
              {result.isLoading ? 'Saving…' : 'Save profile'}
            </Button>
          </form>
        )}
      </Card>
      {profile.data?.instructor_id && (
        <Card className="p-6">
          <h3 className="text-lg font-semibold text-heading">My skills</h3>
          <p className="mb-5 mt-1 text-sm text-neutral-600">
            {w.Clients} are only offered {w.staffs} whose skills suit them, so keep these up to date.
          </p>
          <SkillsEditor coachId={profile.data.instructor_id} self />
        </Card>
      )}
      {profile.data?.instructor_id && <GoogleCalendarCard />}
      <NotificationSettings isAdmin={profile.data?.role === 'admin'} />
      <SecuritySettings />
    </div>
  );
}
