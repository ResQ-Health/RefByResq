import { ApiFailure } from '../contract/contract';

/** What a screen needs to show a problem: a short title, one plain sentence, and whether retrying can help. */
export interface ProblemView {
  title: string;
  detail: string;
  retryable: boolean;
  /** Epoch ms when the doctor can try again (locks and cooldowns). */
  until?: number;
}

export class ShapeError extends Error {
  readonly endpoint: string;
  constructor(endpoint: string) {
    super(`Unexpected response from ${endpoint}`);
    this.endpoint = endpoint;
  }
}

export class TimeoutError extends Error {
  constructor() {
    super('The request took too long.');
    this.name = 'TimeoutError';
  }
}

/**
 * Turns any thrown value into words for the doctor. Never shows server stack traces,
 * raw messages from 5xx responses, or anything that could contain another person's data.
 */
export function describeProblem(err: unknown): ProblemView {
  if (err instanceof TimeoutError) {
    return { title: 'This is taking too long', detail: 'Your connection may be slow. Try again.', retryable: true };
  }
  if (err instanceof ShapeError) {
    return { title: 'Something changed on our side', detail: 'We could not read the answer from ResQ. Try again, or contact support if it keeps happening.', retryable: true };
  }
  if (err instanceof ApiFailure) {
    if (err.network) return { title: 'You are offline', detail: 'Check your connection. Nothing was sent.', retryable: true };
    const code = err.code;
    if (code === 'locked' || code === 'pwlocked') return { title: 'Too many tries', detail: 'For your security, please wait before trying again.', retryable: false, until: err.body?.until };
    if (code === 'cooldown') return { title: 'Please wait a moment', detail: 'You can ask for a new code shortly.', retryable: false, until: err.body?.until };
    switch (err.status) {
      case 400:
      case 409:
        // 4xx messages are written for people by the server and describe the doctor's own input
        return { title: 'Please check and try again', detail: safeServerMessage(err.message), retryable: false };
      case 401:
        return { title: 'Your session has ended', detail: 'Please sign in again.', retryable: false };
      case 403:
        return { title: 'Not available for this account', detail: 'This app is for doctors. Sign in with your doctor account.', retryable: false };
      case 404:
        return { title: 'Not found', detail: 'It may have been removed, or the link is wrong.', retryable: false };
      case 429:
        return { title: 'Too many requests', detail: 'Please wait a minute and try again.', retryable: true, until: err.body?.until };
      case 503:
        return { title: 'Service unavailable', detail: 'Part of ResQ is down right now. Try again shortly.', retryable: true };
      default:
        return { title: 'Something went wrong', detail: 'Please try again. If it keeps happening, contact support.', retryable: true };
    }
  }
  return { title: 'Something went wrong', detail: 'Please try again.', retryable: true };
}

/** Keeps server text short and plain; falls back to a generic line if it looks technical. */
export function safeServerMessage(message: string | undefined): string {
  const m = (message ?? '').trim();
  if (!m || m.length > 160 || /error|exception|stack|mongo|undefined|null|\bat \w+\.|<|>/i.test(m)) {
    return 'Some details were not accepted.';
  }
  return m;
}
