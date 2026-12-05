import { threadLineContinues } from './thread-branch';

describe('threadLineContinues', () => {
  it('runs the line down to the last branch and stops there', () => {
    // Branch, continued reply, branch, continued reply.
    expect(threadLineContinues([true, false, true, false])).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('draws no line below a single reply', () => {
    expect(threadLineContinues([true])).toEqual([false]);
  });

  it('runs past every row when a further branch follows (a sending reply)', () => {
    expect(threadLineContinues([true, false], { trailingBranch: true })).toEqual([
      true,
      true,
    ]);
  });
});
