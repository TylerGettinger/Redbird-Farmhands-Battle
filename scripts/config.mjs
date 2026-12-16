// Settings for Prospect Battle.
export const CONFIG = {
  // Data pull (scripts/fetch-players.mjs)
  orgId: 138,                     // St. Louis Cardinals
  poolSeasons: [2024, 2025, 2026],// anyone on a Cardinals affiliate roster in these seasons
  maxAgeAtStart: 27,              // drop org-filler vets older than this in their first pool season
  vetMlbAB: 130,                  // drop established big leaguers (rehab stints): MLB AB before 2024...
  vetMlbIP: 50,                   // ...or MLB innings before 2024
  firstDraftYear: 2012,

  // Who is draftable (scripts/rate-players.mjs)
  minPA: 60,                      // hitters need this many 2024–26 plate appearances
  minIP: 20,                      // pitchers need this many 2024–26 innings
};
