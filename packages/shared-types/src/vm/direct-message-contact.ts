export type DirectMessageContact = {
  id: string;
  name: string;
  /** `staff` and `child` only when the caller asks for everyone (`includeAll`). */
  kind: 'guardian' | 'educator' | 'staff' | 'child';
};
