import { describe, expect, it } from 'vitest';
import { matchMessageListLine } from './message-list-lines';

describe('matchMessageListLine', () => {
  it.each([
    ['- milk', 'milk'],
    ['* milk', 'milk'],
    ['• milk', 'milk'],
    ['◦ milk', 'milk'],
    ['▪ milk', 'milk'],
    ['– milk', 'milk'],
    ['- milk', 'milk'],
    ['-\tmilk', 'milk'],
    ['  - milk', 'milk'],
    ['-   milk', 'milk'],
    ['- milk\r', 'milk'],
  ])('reads %j as a bullet', (line, content) => {
    expect(matchMessageListLine(line)).toMatchObject({ kind: 'bullet', content });
  });

  it.each([
    ['1. first', '1', 'first'],
    ['2) second', '2', 'second'],
    ['10. tenth', '10', 'tenth'],
    [' 3. indented', '3', 'indented'],
    ['4. nbsp', '4', 'nbsp'],
  ])('reads %j as numbered', (line, number, content) => {
    expect(matchMessageListLine(line)).toMatchObject({
      kind: 'numbered',
      number,
      content,
    });
  });

  it.each([
    'just text',
    '-5 degrees outside',
    '*bold*',
    '- ',
    '-',
    '2024. Was a big year',
    '3:30-4:30 works',
    '    - four spaces is a code-ish indent, not a list',
    '— Mark Twain',
  ])('keeps %j as plain text', (line) => {
    expect(matchMessageListLine(line).kind).toBe('plain');
  });

  it('reports the prefix length so callers can keep absolute offsets', () => {
    expect(matchMessageListLine('  • item').prefixLength).toBe(4);
    expect(matchMessageListLine('12) item').prefixLength).toBe(4);
    expect(matchMessageListLine('plain').prefixLength).toBe(0);
  });

  it('strips a trailing carriage return from plain lines', () => {
    expect(matchMessageListLine('intro\r')).toEqual({
      kind: 'plain',
      content: 'intro',
      prefixLength: 0,
    });
  });
});
