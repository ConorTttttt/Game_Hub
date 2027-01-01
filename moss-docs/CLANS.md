# Friends, match invitations and clans

All three use the public lobby network to find each other, and send messages to one player at a time.

## Friends

`src/renderer/src/lobby/friends.ts`. The friends list stays on each computer. Two players are friends once both agree.

## Match invitations

`src/renderer/src/open-matches/`. The host of a match can invite friends and clan members who are online. They get a place without being let in one by one. A match can also stay off the public list, and then only invited players hear of it.

## Clans

`src/renderer/src/clans/` (app), `src/main/clan.ts` (installing), `dnas/clan/` (Holochain).

- Each clan is a private Holochain network of its own, made from a random seed. Each member has a key that they use only there.
- To get in, a key needs an admission signed by the leader, or by an officer whom the leader appointed. Every member checks it.
- Holochain cannot take an admission back. When the leader removes a member or takes away the officer role, the clan therefore moves to a new network. The leader's Game Hub hands the new address to each remaining member over the lobby, when both are online. A removed member keeps what they saw before.
- The clan is not visible in the lobby. Showing the tag to everybody is a choice of each member, and is off at first. Anybody can type a tag in front of their nickname, so a tag proves nothing. The member list does.
- Members can find out each other's IP address, unless the relay-only network setting covers the clan (`getHideAddress`).

### Chat

`clan-chat.ts` in the app, `chat.rs` in the coordinator zome.

- Messages are entries in the clan's network, so members who were away read them later. Members who are online also get them directly as a signal.
- The chat shows the newest 200 messages of the last 30 days. Older ones stay in the network's data on the members' computers, but the app no longer shows them.
- Authors can delete their messages for everybody. This takes them out of the chat. It cannot erase what somebody already received.
- When the clan moves to a new network, each member's app keeps the messages that it showed. Members who join after the move do not see those.
- Messages of players whom I blocked are hidden. Reporting uses the same dialog as in the lobby.

Limits: one clan at a time, 50 members, and the leader cannot hand the clan over. A player whom an officer let in just before a move may need a new invitation.

Tests: `tests/src/clan` (Holochain) and `tests/e2e/slow/24.clans.spec.ts` (two Game Hubs).
