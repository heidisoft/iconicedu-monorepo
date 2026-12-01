import React from 'react';
import { SearchableSelectionSheet as SelectionContent } from '@iconicedu/ui-native/components/searchable-selection-sheet';
import { NativeSheet } from './native-sheet';

export type { SelectionOption } from '@iconicedu/ui-native/components/searchable-selection-sheet';

/** App routing adapter: shared selection content inside a platform sheet. */
export function SearchableSelectionSheet(
  props: React.ComponentProps<typeof SelectionContent>,
) {
  if (props.embedded) return <SelectionContent {...props} />;
  return (
    <NativeSheet visible={props.visible} onClose={props.onClose} fullScreen>
      <SelectionContent {...props} embedded />
    </NativeSheet>
  );
}
