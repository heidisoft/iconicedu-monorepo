/** Organization details on Admin → Settings → General (settings.general). */
export interface OrgProfileVM {
  id: string;
  name: string;
  /** The org's web address segment; shown, not edited here. */
  slug: string;
  contactEmail: string | null;
  contactPhone: string | null;
  websiteUrl: string | null;
  address: string | null;
  /** IANA timezone the organization works in; separate from the billing timezone. */
  timezone: string | null;
}

/** Every field is sent; empty optional fields are null. */
export interface OrgProfileInput {
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  websiteUrl: string | null;
  address: string | null;
  timezone: string | null;
}
