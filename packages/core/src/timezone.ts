const GROUPS: Record<string, string> = {
  "America/New_York": "CT DC DE FL GA IN KY MA MD ME MI NC NH NJ NY OH PA RI SC VA VT WV",
  "America/Chicago": "AL AR IA IL KS LA MN MO MS ND NE OK SD TN TX WI",
  "America/Denver": "CO ID MT NM UT WY",
  "America/Phoenix": "AZ",
  "America/Los_Angeles": "CA NV OR WA",
  "America/Anchorage": "AK",
  "Pacific/Honolulu": "HI",
  "America/Puerto_Rico": "PR",
};
const BY_STATE = new Map(Object.entries(GROUPS).flatMap(([zone, states]) => states.split(" ").map((s) => [s, zone] as const)));

/** The zone most of a US state uses. Works offline; states split between zones may need a manual change. */
export const suggestTimeZone = (region: string): string | undefined => BY_STATE.get(region.trim().toUpperCase());
