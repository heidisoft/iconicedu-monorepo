import { act, renderHook } from '@testing-library/react-native';
import { usePullToRevealSearch } from './use-pull-to-reveal-search';

const layout = (height: number) =>
  ({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }) as never;

function setup(keepVisible = false) {
  const scrollToOffset = jest.fn();
  const hook = renderHook(
    ({ keep }) => usePullToRevealSearch({ keepVisible: keep, hideOffset: 52 }),
    { initialProps: { keep: keepVisible } },
  );
  (hook.result.current.listRef as { current: unknown }).current = { scrollToOffset };
  return { ...hook, scrollToOffset };
}

it('opens the list already scrolled past the search, with no scroll call', () => {
  const { result, scrollToOffset } = setup();
  expect(result.current.initialContentOffset).toEqual({ x: 0, y: 52 });
  act(() => result.current.onListLayout(layout(600)));
  expect(scrollToOffset).not.toHaveBeenCalled();
});

it('keeps the starting offset fixed so iOS never jumps when searching starts', () => {
  const { result, rerender } = setup();
  const first = result.current.initialContentOffset;
  rerender({ keep: true });
  expect(result.current.initialContentOffset).toBe(first);
});

it('gives even a short list room to tuck the search away from the first frame', () => {
  const { result } = setup();
  expect(result.current.contentMinHeight).toBeGreaterThan(52);
  act(() => result.current.onListLayout(layout(500)));
  expect(result.current.contentMinHeight).toBe(552);
});

it('snaps natively between shown and tucked away, but not mid-search', () => {
  const { result, rerender } = setup();
  expect(result.current.snapToOffsets).toEqual([0, 52]);
  rerender({ keep: true });
  expect(result.current.snapToOffsets).toBeUndefined();
});

it('reveals the search when the list remounts mid-search', () => {
  const { result, scrollToOffset } = setup(true);
  act(() => result.current.onListLayout(layout(600)));
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
});

it('only tucks the search away once searching has ended', () => {
  const { result, rerender, scrollToOffset } = setup(true);
  act(() => result.current.hide());
  expect(scrollToOffset).not.toHaveBeenCalled();
  rerender({ keep: false });
  act(() => result.current.hide());
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 52, animated: true });
});
