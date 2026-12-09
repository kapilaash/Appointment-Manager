import { useMeQuery } from '../auth/api';
import { wordsFrom } from './terms';

/** The signed-in person's organisation's words (defaults when there is none). */
export function useWords() {
  const me = useMeQuery();
  return wordsFrom(me.data?.organization?.terms);
}
