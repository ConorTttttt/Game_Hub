# Career and leaderboards

`src/renderer/src/career/` (app), `src/main/records.ts` (installing). The Holochain part, `ironhold-records.happ`, comes from the `holochain` folder of the Operation Ironhold repository. Build it there with `build.sh` and copy it to `resources/default-apps/`.

## Where the results come from

- After a match, every player's game signs the same result. Only matches that everybody signed the same way count.
- The results are kept in a Holochain network of their own. Each computer joins it with a new key, and only after the player presses "Start my career".
- The network holds keys, kills, points, endings and guns, but no names. Entries cannot be deleted. Players who take part can find out each other's IP address.
- The game records matches with `signedResults` of the Weave API (`signed-results.ts`). Only Operation Ironhold from the store may use it, and only after the player started their career. Each player's report lists their own kills per gun.
- The players of a match learn each other's records key, also from a player who does not show their career.
- Somebody who left a match early can still confirm it: `unreported` lists the matches in which all others say the same.

## Whose career it is

`career-messages.ts`. Friends and clan members tell each other their records key over the lobby, when both are online. The records key signs the lobby key, so nobody can pass off the career of somebody else as their own.

A player can stop showing their career. The others then remove it from their tables the next time both are online.

## Leaderboards

`leaderboard.ts`. There is one table for friends and one for the clan, by wins, kills or win rate. All modes in which players fight each other count together, and each mode can be shown alone. Nobody wins in Survival, so it is ranked by the best wave. The win rate counts from 5 matches on.

## New modes and guns

The network does not know the modes, only whether players fight each other or play together. So a new mode or gun starts counting without a new network. One that this version does not know is shown by its id. Its name belongs in `mode-labels.ts` or `career-record.ts`, and a mode that can be opened from the list of open matches in `open-matches/modes.ts`. Add it there only once the store has a version of the game that can play it.

A change in `holochain/records/integrity` does start a new, empty network. Then `RECORDS_NETWORK_SEED` in `src/main/records.ts` has to change too, because the app of the old one is still installed.

## Limits

- Signatures prove that the players agreed, not that they played. Friends can agree on a made-up result. This is why there is no public leaderboard.
- The guns are the word of each player's own game. They can never add up to more than the kills that everybody signed.

Tests: `src/renderer/src/career/*.test.ts`, `tests/e2e/slow/25.career.spec.ts` (two Game Hubs), and `17.ironhold.spec.ts` (a real match of Ironhold, from the list to the career).
