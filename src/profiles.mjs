import { createHash } from 'node:crypto';
import { feeBandForArea } from './checklist.mjs';

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * Demo application builders. The careful filer fills every field correctly;
 * the sloppy filer makes the classic mistakes: a malformed ID, an unknown
 * activity code, a declared fee band that contradicts the site area, and an
 * attachment hash that does not match the attachment.
 */

export function carefulApplication(overrides = {}) {
  const attachmentContent = 'Site plan and safety statement for Warung Kopi Melati.';
  const siteAreaSqm = 120;
  return {
    applicationId: 'APP-CAREFUL-001',
    applicantName: 'Warung Kopi Melati',
    applicantId: 'ID-482910',
    activityCode: 'FOOD',
    siteAreaSqm,
    startDate: '2027-01-05',
    endDate: '2027-07-05',
    declaredFeeBand: feeBandForArea(siteAreaSqm),
    contactEmail: 'owner@warungmelati.example',
    attachmentContent,
    attachmentSha256: sha256(attachmentContent),
    ...overrides,
  };
}

export function sloppyApplication(overrides = {}) {
  const attachmentContent = 'Rough sketch, will fix later.';
  return {
    applicationId: 'APP-SLOPPY-001',
    applicantName: 'Toko Berkah', // passes: name is fine, the mess is elsewhere
    applicantId: 'ID482910', // fails: missing dash, wrong format
    activityCode: 'GROCERY', // fails: not a published activity code
    siteAreaSqm: 120,
    startDate: '2027-01-05',
    endDate: '2027-07-05',
    declaredFeeBand: 'A', // fails: 120 sqm derives band B, not A
    contactEmail: 'berkah@toko', // fails: no dot in the domain part
    attachmentContent,
    attachmentSha256: sha256('some other document entirely'), // fails: hash mismatch
    ...overrides,
  };
}

/** The sloppy filer's draft after a careful pre-check: everything fixed. */
export function fixedSloppyApplication(overrides = {}) {
  const base = sloppyApplication();
  const attachmentSha256 = sha256(base.attachmentContent);
  return {
    ...base,
    applicantId: 'ID-903114',
    activityCode: 'RETAIL',
    declaredFeeBand: feeBandForArea(base.siteAreaSqm),
    contactEmail: 'berkah@toko.example',
    attachmentSha256,
    ...overrides,
  };
}
