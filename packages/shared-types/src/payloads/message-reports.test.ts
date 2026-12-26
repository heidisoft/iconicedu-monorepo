import { describe, expect, it } from 'vitest';
import {
  MESSAGE_REPORT_REASONS,
  MESSAGE_REPORT_REASON_DETAILS,
  isMessageReportReason,
  isPostingPauseHours,
} from './message-reports';

describe('message reports', () => {
  it('explains every reason and puts child safety first', () => {
    expect(MESSAGE_REPORT_REASONS[0]).toBe('child_safety');
    for (const reason of MESSAGE_REPORT_REASONS) {
      expect(MESSAGE_REPORT_REASON_DETAILS[reason].label).toBeTruthy();
    }
  });

  it('accepts only the listed reasons and pause lengths', () => {
    expect(isMessageReportReason('spam')).toBe(true);
    expect(isMessageReportReason('boring')).toBe(false);
    expect(isPostingPauseHours(24)).toBe(true);
    expect(isPostingPauseHours('24')).toBe(false);
    expect(isPostingPauseHours(9999)).toBe(false);
  });
});
