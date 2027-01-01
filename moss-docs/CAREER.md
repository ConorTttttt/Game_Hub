# Career and leaderboards

`src/renderer/src/career/` (app), `src/main/records.ts` (installing). The Holochain part, `ironhold-records.happ`, comes from the `holochain` folder of the Operation Ironhold repository. Build it there with `build.sh` and copy it to `resources/default-apps/`.

## Where the results come from

- After a match, every player's game signs the same result. Only matches that everybody signed the same way count.
- The results are kept in a Holochain network of their own. Each computer joins it with a new key, and only after the player presses "Start my career".
- The network holds keys, kills, endings and guns, but no names. Entries cannot be deleted. Players who take part can find out each other's IP address.
- A game stores results through its records zome: `sign_match`, `start_match` and `report_match`. Each player's report lists their own kills per gun.

## Whose career it is

`career-messages.ts`. Friends and clan members tell each other their records key over the lobby, when both are online. The records key signs the lobby key, so nobody can pass off the career of somebody else as their own.

A player can stop showing their career. The others then remove it from their tables the next time both are online.

## Leaderboards

`leaderboard.ts`. There is one table for friends and one for the clan, by wins, kills or win rate. All modes except co-op count together, and each mode can be shown alone. The win rate counts from 5 matches on.

## Limits

- Signatures prove that the players agreed, not that they played. Friends can agree on a made-up result. This is why there is no public leaderboard.
- The guns are the word of each player's own game. They can never add up to more than the kills that everybody signed.

Tests: `src/renderer/src/career/*.test.ts` and `tests/e2e/slow/25.career.spec.ts` (two Game Hubs).
