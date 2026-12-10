// Which refused progress saves are worth trying again. Shared by the session
// player (scormApi.ts) and the dispatch content shim, which retry on the same
// 15-second idiom and must agree on when to stop.
//
// Transient means waiting can fix it: no answer at all (0, the API restarting
// or the network gone), a timeout, rate limiting, and the server's own errors.
// Every other refusal gives the same answer however often it is asked. Retrying
// a 401 every 15 seconds without limit is how one tab left open overnight sent
// 4,841 refused saves while its learner kept working with nothing saved.
export function isTransientSaveStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}
