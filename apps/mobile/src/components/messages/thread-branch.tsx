import React from 'react';
import { View } from 'react-native';

const LINE_WIDTH = 1.5;

export type ThreadBranchGeometry = {
  /** Horizontal centre of the thread line, from the row's left edge. */
  lineX: number;
  /** Indent of the row content; the branch curves from the line to here. */
  gutter: number;
  /** Corner radius of the curve into each reply's avatar. */
  radius: number;
};

/**
 * One row of an inline thread, indented off a vertical thread line that runs
 * from the parent message down to the last reply. A `branch` row curves off
 * the line into its avatar; a `pass` row (a continued reply, "View earlier",
 * an unread divider) lets the line run past. Rows must sit flush against each
 * other (space them with `paddingTop`, not a flex gap or margins) so the line
 * never breaks.
 */
export function ThreadBranch({
  kind,
  continues,
  color,
  geometry,
  paddingTop = 0,
  branchY,
  children,
}: {
  kind: 'branch' | 'pass';
  /** The line carries on below this row to a later branch. */
  continues: boolean;
  color: string;
  geometry: ThreadBranchGeometry;
  paddingTop?: number;
  /** Where the curve meets the avatar's centre, from the row's top edge. */
  branchY?: number;
  children: React.ReactNode;
}) {
  const lineLeft = geometry.lineX - LINE_WIDTH / 2;
  return (
    <View style={{ paddingLeft: geometry.gutter, paddingTop }}>
      {continues ? (
        <View
          testID="thread-line"
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: lineLeft,
            top: 0,
            bottom: 0,
            width: LINE_WIDTH,
            backgroundColor: color,
          }}
        />
      ) : null}
      {kind === 'branch' && branchY !== undefined ? (
        <View
          testID="thread-branch"
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: lineLeft,
            top: 0,
            width: geometry.gutter - lineLeft,
            height: branchY,
            borderLeftWidth: LINE_WIDTH,
            borderBottomWidth: LINE_WIDTH,
            borderBottomLeftRadius: geometry.radius,
            borderColor: color,
          }}
        />
      ) : null}
      {children}
    </View>
  );
}

/**
 * For each row, whether the thread line continues below it: it runs down to
 * the last branch and stops there, or past every row when a further branch
 * follows them (a reply that is still sending).
 */
export function threadLineContinues(
  branchStarts: boolean[],
  { trailingBranch = false }: { trailingBranch?: boolean } = {},
): boolean[] {
  const lastBranch = trailingBranch
    ? branchStarts.length
    : branchStarts.lastIndexOf(true);
  return branchStarts.map((_, index) => index < lastBranch);
}
