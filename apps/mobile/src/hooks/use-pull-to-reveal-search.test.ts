import { act, renderHook } from '@testing-library/react-native';
import {
  resolveSearchSnapOffset,
  usePullToRevealSearch,
} from './use-pull-to-reveal-search';

const layout = (height: number) =>
  ({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }) as never;
const scroll = (y: number, velocity = 0) =>
  ({
    nativeEvent: { contentOffset: { x: 0, y }, velocity: { x: 0, y: velocity } },
  }) as never;

function setup(keepVisible = false) {
  const scrollToOffset = jest.fn();
  const hook = renderHook(
    ({ keep }) => usePullToRevealSearch({ keepVisible: keep, restingGap: 14 }),
    { initialProps: { keep: keepVisible } },
  );
  (hook.result.current.listRef as { current: unknown }).current = { scrollToOffset };
  return { ...hook, scrollToOffset };
}

beforeEach(() => {
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 0;
  });
});
afterEach(() => jest.restoreAllMocks());

describe('resolveSearchSnapOffset', () => {
  it.each([
    [10, 0],
    [29, 0],
    [31, 60],
    [59, 60],
  ])('settles a release at %p inside a 60pt search on %p', (y, target) => {
    expect(resolveSearchSnapOffset(y, 60)).toBe(target);
  });
  it.each([-40, 0, 60, 200])('leaves %p alone (refresh pull, edges, list body)', (y) => {
    expect(resolveSearchSnapOffset(y, 60)).toBeNull();
  });
  it('does nothing before the search is measured', () => {
    expect(resolveSearchSnapOffset(10, 0)).toBeNull();
  });
});

describe('usePullToRevealSearch', () => {
  it('tucks the search away when it first lays out, keeping the resting gap', () => {
    const { result, scrollToOffset } = setup();
    act(() => result.current.onHeaderLayout(layout(74)));
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 60, animated: false });
  });

  it('gives short lists room to scroll the search out of view', () => {
    const { result } = setup();
    act(() => {
      result.current.onListLayout(layout(500));
      result.current.onHeaderLayout(layout(74));
    });
    expect(result.current.contentMinHeight).toBe(560);
  });

  it('keeps the search on screen while searching', () => {
    const { result, scrollToOffset } = setup(true);
    act(() => result.current.onHeaderLayout(layout(74)));
    act(() => result.current.onScrollEndDrag(scroll(40)));
    expect(scrollToOffset).not.toHaveBeenCalled();
    act(() => result.current.onScrollEndDrag(scroll(20)));
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
  });

  it('snaps a slow release and waits for a fling to finish', () => {
    const { result, scrollToOffset } = setup();
    act(() => result.current.onHeaderLayout(layout(74)));
    scrollToOffset.mockClear();
    act(() => result.current.onScrollEndDrag(scroll(40, 2)));
    expect(scrollToOffset).not.toHaveBeenCalled();
    act(() => result.current.onMomentumScrollEnd(scroll(40)));
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 60, animated: true });
    act(() => result.current.onScrollEndDrag(scroll(12)));
    expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: true });
  });

  it('hides again on request once searching ends', () => {
    const { result, rerender, scrollToOffset } = setup(true);
    act(() => result.current.onHeaderLayout(layout(74)));
    rerender({ keep: false });
    act(() => result.current.hide());
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 60, animated: true });
  });
});
