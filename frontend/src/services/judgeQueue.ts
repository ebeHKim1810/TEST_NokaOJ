import { api } from './api';

const MAX_WAIT_MS = 10 * 60_000;
const MAX_FAILURES_IN_A_ROW = 5;

interface WaitOptions {
  /** Called with the number of submissions ahead, or null once the submission left the queue. */
  onQueue?: (ahead: number | null) => void;
  onUpdate?: (submission: any) => void;
  isCancelled?: () => boolean;
}

/**
 * Waits until a submission is judged. While it is queued only the cheap in-memory queue
 * endpoint is polled. Returns null if cancelled or still not judged after MAX_WAIT_MS.
 */
export async function waitForJudgement(
  submissionId: number | string,
  { onQueue, onUpdate, isCancelled }: WaitOptions
): Promise<any | null> {
  const deadline = Date.now() + MAX_WAIT_MS;
  let failures = 0;
  while (Date.now() < deadline) {
    let ahead: number | null = null;
    try {
      ahead = (await api.getSubmissionQueue(submissionId)).ahead;
      if (isCancelled?.()) return null;
      onQueue?.(ahead);
      if (ahead === null) {
        const submission = await api.getSubmission(submissionId);
        if (isCancelled?.()) return null;
        onUpdate?.(submission);
        if (submission.status === 'COMPLETED') return submission;
      }
      failures = 0;
    } catch (err) {
      failures += 1;
      if (failures >= MAX_FAILURES_IN_A_ROW) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, ahead !== null && ahead > 3 ? 1500 : 700));
    if (isCancelled?.()) return null;
  }
  return null;
}

export function describeQueue(ahead: number | null): string {
  if (ahead === null) return 'Đang lấy kết quả...';
  if (ahead === 0) return 'Đang chấm bài của bạn...';
  return `Đang chờ chấm · còn ${ahead} bài phía trước`;
}
