import { BadRequestException } from '@nestjs/common';
import {
  mayRestrict,
  parseReportAction,
  parseReportNote,
  reportPermission,
} from './message-reports.service';

describe('message report rules', () => {
  it('gives confidential reports to a different permission', () => {
    expect(reportPermission(false)).toBe('messages.moderate');
    expect(reportPermission(true)).toBe('support.confidential');
  });

  it('never restricts an owner, and staff only by an owner', () => {
    expect(mayRestrict(['owner'], ['owner'])).toBe(false);
    expect(mayRestrict(['owner'], ['staff'])).toBe(true);
    expect(mayRestrict(['admin'], ['staff'])).toBe(false);
    expect(mayRestrict(['staff'], ['admin', 'educator'])).toBe(false);
    expect(mayRestrict(['staff'], ['guardian'])).toBe(true);
    expect(mayRestrict(['staff'], [])).toBe(true);
  });

  it('accepts only listed actions and pause lengths', () => {
    expect(parseReportAction({ action: 'close', hours: 5 })).toEqual({ action: 'close' });
    expect(parseReportAction({ action: 'pause', hours: 24 })).toEqual({
      action: 'pause',
      hours: 24,
    });
    for (const bad of [undefined, {}, { action: 'ban' }, { action: 'pause', hours: 5 }]) {
      expect(() => parseReportAction(bad)).toThrow(BadRequestException);
    }
  });

  it('tidies the note and limits it', () => {
    expect(parseReportNote('  hm ')).toBe('hm');
    expect(parseReportNote('  ')).toBeNull();
    expect(parseReportNote(undefined)).toBeNull();
    expect(() => parseReportNote('x'.repeat(1001))).toThrow(BadRequestException);
    expect(() => parseReportNote({})).toThrow(BadRequestException);
  });
});
