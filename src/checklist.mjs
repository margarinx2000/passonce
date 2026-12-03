import { createHash } from 'node:crypto';

/**
 * The desk's published validation checklist.
 *
 * This is the exact list the desk judges every application against. It is
 * published (GET /checklist), hashed, and — in the full product — mirrored as
 * text records on the desk's ENS name so a filer can verify, before paying,
 * the checklist it will be judged against. Validation is deterministic: the
 * same application always produces the same per-item verdicts.
 *
 * An "application" is a permit-style filing:
 * {
 *   applicationId: string,          // filer's own reference for this filing
 *   applicantName: string,
 *   applicantId: string,            // "ID-" + 6 digits
 *   activityCode: string,           // one of ACTIVITY_CODES
 *   siteAreaSqm: number,
 *   startDate: string,              // ISO date, YYYY-MM-DD
 *   endDate: string,                // ISO date, after startDate
 *   declaredFeeBand: string,        // band computed from siteAreaSqm
 *   contactEmail: string,
 *   attachmentContent: string,      // the attachment itself (plain text)
 *   attachmentSha256: string        // sha256 hex of attachmentContent
 * }
 */

export const ACTIVITY_CODES = ['RETAIL', 'FOOD', 'WORKSHOP', 'OFFICE'];

/** Fee band the desk derives from site area; the filer must declare it back. */
export function feeBandForArea(siteAreaSqm) {
  if (typeof siteAreaSqm !== 'number' || !(siteAreaSqm > 0)) return null;
  if (siteAreaSqm <= 50) return 'A';
  if (siteAreaSqm <= 200) return 'B';
  if (siteAreaSqm <= 1000) return 'C';
  return 'D';
}

const isIsoDate = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export const CHECKLIST = [
  {
    id: 'applicant-name',
    label: 'Applicant name present (3-80 chars)',
    check: (a) =>
      typeof a.applicantName === 'string' &&
      a.applicantName.trim().length >= 3 &&
      a.applicantName.trim().length <= 80,
    detail: (a) => `applicantName=${JSON.stringify(a.applicantName)}`,
  },
  {
    id: 'applicant-id-format',
    label: 'Applicant ID matches ID-NNNNNN',
    check: (a) => typeof a.applicantId === 'string' && /^ID-\d{6}$/.test(a.applicantId),
    detail: (a) => `applicantId=${JSON.stringify(a.applicantId)}`,
  },
  {
    id: 'activity-code',
    label: `Activity code is one of ${ACTIVITY_CODES.join(', ')}`,
    check: (a) => ACTIVITY_CODES.includes(a.activityCode),
    detail: (a) => `activityCode=${JSON.stringify(a.activityCode)}`,
  },
  {
    id: 'site-area',
    label: 'Site area is a number in (0, 10000] sqm',
    check: (a) =>
      typeof a.siteAreaSqm === 'number' && a.siteAreaSqm > 0 && a.siteAreaSqm <= 10000,
    detail: (a) => `siteAreaSqm=${JSON.stringify(a.siteAreaSqm)}`,
  },
  {
    id: 'date-window',
    label: 'Dates are ISO, end after start, span at most 366 days',
    check: (a) => {
      if (!isIsoDate(a.startDate) || !isIsoDate(a.endDate)) return false;
      const span = (Date.parse(a.endDate) - Date.parse(a.startDate)) / 86400000;
      return span > 0 && span <= 366;
    },
    detail: (a) => `startDate=${JSON.stringify(a.startDate)} endDate=${JSON.stringify(a.endDate)}`,
  },
  {
    id: 'fee-band-consistency',
    label: 'Declared fee band equals the band derived from site area',
    check: (a) => feeBandForArea(a.siteAreaSqm) !== null && a.declaredFeeBand === feeBandForArea(a.siteAreaSqm),
    detail: (a) =>
      `declaredFeeBand=${JSON.stringify(a.declaredFeeBand)} derived=${JSON.stringify(feeBandForArea(a.siteAreaSqm))}`,
  },
  {
    id: 'attachment-hash',
    label: 'Attachment hash matches the attachment content',
    check: (a) => {
      if (typeof a.attachmentContent !== 'string' || typeof a.attachmentSha256 !== 'string') return false;
      const digest = createHash('sha256').update(a.attachmentContent, 'utf8').digest('hex');
      return digest === a.attachmentSha256.toLowerCase();
    },
    detail: (a) => `attachmentSha256=${JSON.stringify(a.attachmentSha256)}`,
  },
  {
    id: 'contact-email',
    label: 'Contact email is well-formed',
    check: (a) => typeof a.contactEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.contactEmail),
    detail: (a) => `contactEmail=${JSON.stringify(a.contactEmail)}`,
  },
];

/** Stable hash of the checklist definition (ids + labels, in order). */
export function checklistHash() {
  const canonical = CHECKLIST.map((i) => `${i.id}:${i.label}`).join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** The publishable form of the checklist (no functions), for /checklist and ENS. */
export function publishedChecklist() {
  return {
    version: 1,
    hash: checklistHash(),
    items: CHECKLIST.map((i) => ({ id: i.id, label: i.label })),
  };
}
