import { currentReleaseNotes } from './release-notes';

// The What's New modal does not scroll and is shown to every profile kind, so the
// note has to stay short enough to fit a small phone.
describe('currentReleaseNotes', () => {
  it('fits the modal: one to five short items', () => {
    expect(currentReleaseNotes.items.length).toBeGreaterThan(0);
    expect(currentReleaseNotes.items.length).toBeLessThanOrEqual(5);
    for (const item of currentReleaseNotes.items) {
      expect(item.length).toBeLessThanOrEqual(90);
    }
  });

  it('has unique items, since each one is a list key', () => {
    expect(new Set(currentReleaseNotes.items).size).toBe(
      currentReleaseNotes.items.length,
    );
  });

  it('is shown to everyone, not only profiles with AI assist', () => {
    expect(currentReleaseNotes.requiresAiAssistEligibility).toBeFalsy();
  });
});
