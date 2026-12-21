import { validateConfig } from '../../shared/testing-config.js';
import { assertAutomationTarget, assertPublicTarget } from '../lib/security.js';

/**
 * Server-side validation: shared field validation plus network safety checks.
 * @param {unknown} raw
 * @returns {Promise<{ok: boolean, errors: Record<string,string>, warnings: string[], config: object|null}>}
 */
export async function validateRunConfig(raw) {
  const result = validateConfig(raw);
  if (!result.ok) return result;

  const warnings = [...result.warnings];
  const errors = {};
  for (const url of result.config.startUrls) {
    const platform = assertAutomationTarget(url);
    if (!platform.ok) {
      errors.startUrls = platform.reason;
      break;
    }
    const check = await assertPublicTarget(url);
    if (!check.ok) {
      errors.startUrls = check.reason;
      break;
    }
  }
  if (Object.keys(errors).length) {
    return { ok: false, errors, warnings, config: null };
  }
  return { ok: true, errors: {}, warnings, config: result.config };
}
