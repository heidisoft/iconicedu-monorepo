export type DirectMessageContact = {
  id: string;
  name: string;
  /** `staff` only when staff ask for colleagues too (`includeStaff`). */
  kind: 'guardian' | 'educator' | 'staff';
};
