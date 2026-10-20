// src/lib/report.ts
// "Report this estimate": the in-app way to flag an AI estimate that looks
// wrong (Play's AI-generated-content policy asks for one; we want the signal
// anyway). POST /report/estimate writes a triage row server-side with the user
// id taken from the JWT. The server limits it to 10 a day and answers 429 with
// its own message, which authFetch turns into a RequestRefusedError.

import { authFetch } from './api';

export type ReportReason = 'wrong_food' | 'wrong_amount' | 'wrong_calories' | 'other';

export const REPORT_REASONS: { key: ReportReason; label: string }[] = [
  { key: 'wrong_food', label: 'Wrong food' },
  { key: 'wrong_amount', label: 'Wrong amount' },
  { key: 'wrong_calories', label: 'Wrong calories' },
  { key: 'other', label: 'Something else' },
];

export interface EstimateReport {
  reason: ReportReason;
  note?: string;
  /** The diary row, when one exists (text logs are written before the card
   *  renders; photo-sheet rows are reported before "Log all"). */
  logId: string | null;
  itemName: string;
  itemKcal: number | null;
  provenance: string;
  surface: 'text' | 'photo';
}

export class ReportFailedError extends Error {
  constructor(public readonly status: number) {
    super(`report/estimate failed: ${status}`);
    this.name = 'ReportFailedError';
  }
}

export async function reportEstimate(r: EstimateReport): Promise<void> {
  const res = await authFetch('/report/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reason: r.reason,
      note: r.note?.trim() || null,
      log_id: r.logId,
      item_name: r.itemName,
      item_kcal: r.itemKcal,
      provenance: r.provenance,
      surface: r.surface,
    }),
  });
  if (!res.ok) throw new ReportFailedError(res.status);
}
