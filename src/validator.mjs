import { CHECKLIST } from './checklist.mjs';

/**
 * Deterministic validator. Runs every checklist item against the application
 * and returns a per-item verdict. No randomness, no clock dependence except
 * the dates inside the application itself: the same input always yields the
 * same output, which is what makes the desk's verdicts auditable against the
 * public HCS log.
 *
 * @param {object} application
 * @returns {{ items: Array<{id, label, pass, detail}>, passedCount: number,
 *             totalCount: number, allPassed: boolean }}
 */
export function validateApplication(application) {
  const app = application && typeof application === 'object' ? application : {};
  const items = CHECKLIST.map((item) => {
    let pass = false;
    let detail = '';
    try {
      pass = item.check(app) === true;
      detail = item.detail(app);
    } catch {
      pass = false;
      detail = 'check error';
    }
    return { id: item.id, label: item.label, pass, detail };
  });
  const passedCount = items.filter((i) => i.pass).length;
  return {
    items,
    passedCount,
    totalCount: items.length,
    allPassed: passedCount === items.length,
  };
}
