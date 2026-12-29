import type { AgentPubKeyB64 } from '@holochain/client';
import type { FriendMessage, PartyFriendAsk } from './messages.js';

/** More open requests than this are more than a person can answer. */
const MAX_REQUESTS = 20;
const MAX_CODES = 50;
const MAX_REMOVED = 200;

/**
 * Somebody on my list, known by their key in the lobby. That key stays the same for
 * as long as they keep Game Hub's data, whatever nickname they use.
 */
export type Friend = {
  agent: AgentPubKeyB64;
  nickname: string;
  /** `asked`: they are on my list, but I have not heard that I am on theirs. */
  state: 'asked' | 'friends';
  /** Their key in parties, if one of us asked the other in a party. */
  partyKey?: AgentPubKeyB64;
  /** Who they are in a party, as long as they have not confirmed it from the lobby. */
  claim?: PartyClaim;
};

/** The party member who gave me this code says that a key in the lobby is theirs. */
export type PartyClaim = { code: string; partyKey: AgentPubKeyB64 };

export type FriendRequest = {
  agent: AgentPubKeyB64;
  nickname: string;
  claim?: PartyClaim;
};

/** What is kept of the friends list on this computer. */
export type SavedFriends = {
  friends: Friend[];
  /** Party members whom I asked, by the code that they answer with. */
  friendCodes: PartyClaim[];
  /** Former friends, who are told so when they come online. */
  unfriended: AgentPubKeyB64[];
};

export const NO_FRIENDS: SavedFriends = { friends: [], friendCodes: [], unfriended: [] };

export interface FriendsDeps {
  saved(): SavedFriends;
  save(change: Partial<SavedFriends>): void;
  requests(): FriendRequest[];
  setRequests(requests: FriendRequest[]): void;
  nickname(): string;
  /** Does nothing while I am not in the lobby. */
  send(message: FriendMessage, to: AgentPubKeyB64): Promise<void>;
  onRequest(request: FriendRequest): void;
}

/**
 * Who my friends are. Two players are friends when each has the other on their list.
 * A `friend` message says "you are on my list". It is repeated until the other says
 * the same, so a lost message only causes a delay.
 */
export class Friends {
  /** Whom I turned down since Game Hub started, so that they cannot keep asking. */
  private readonly declined = new Set<AgentPubKeyB64>();

  constructor(private readonly deps: FriendsDeps) {}

  find(agent: AgentPubKeyB64): Friend | undefined {
    return this.deps.saved().friends.find((f) => f.agent === agent);
  }

  isFriend(agent: AgentPubKeyB64): boolean {
    return this.find(agent)?.state === 'friends';
  }

  /** Asks a player in the lobby, or agrees if they asked me. */
  async add(agent: AgentPubKeyB64, nickname: string) {
    if (this.find(agent)) return;
    const request = this.deps.requests().find((r) => r.agent === agent);
    if (request) return this.accept(request);
    this.put({ agent, nickname, state: 'asked' });
    await this.tell(agent);
  }

  async accept(request: FriendRequest) {
    const { agent, nickname, claim } = request;
    this.dropRequest(agent);
    // A party member who asked does not know my key in the lobby, so they have to hear it first.
    this.put({ agent, nickname, claim, state: claim ? 'asked' : 'friends' });
    await this.tell(agent);
  }

  async decline({ agent }: FriendRequest) {
    this.declined.add(agent);
    this.dropRequest(agent);
    await this.deps.send({ type: 'unfriend' }, agent);
  }

  async remove(agent: AgentPubKeyB64) {
    this.dropRequest(agent);
    if (!this.find(agent)) return;
    const { friends, unfriended, friendCodes } = this.deps.saved();
    const partyKey = this.find(agent)?.partyKey;
    this.deps.save({
      friends: friends.filter((f) => f.agent !== agent),
      // An old code must not bring them back.
      friendCodes: friendCodes.filter((c) => c.partyKey !== partyKey),
      unfriended: [...unfriended, agent].slice(-MAX_REMOVED),
    });
    await this.deps.send({ type: 'unfriend' }, agent);
  }

  /** Makes the code with which a party member can answer from the lobby. */
  codeFor(partyKey: AgentPubKeyB64): string {
    const { friendCodes } = this.deps.saved();
    const known = friendCodes.find((c) => c.partyKey === partyKey);
    if (known) return known.code;
    const code = crypto.randomUUID();
    this.deps.save({ friendCodes: [...friendCodes, { code, partyKey }].slice(-MAX_CODES) });
    return code;
  }

  /** A player came into the lobby. */
  async appeared(agent: AgentPubKeyB64) {
    if (this.find(agent)?.state === 'asked') await this.tell(agent);
    else if (this.deps.saved().unfriended.includes(agent)) {
      await this.deps.send({ type: 'unfriend' }, agent);
    }
  }

  /** Asks again wherever an answer is missing. */
  async repeat(online: AgentPubKeyB64[]) {
    const unanswered = this.deps
      .saved()
      .friends.filter((f) => f.claim || (f.state === 'asked' && online.includes(f.agent)));
    await Promise.all(unanswered.map((f) => this.tell(f.agent)));
  }

  rename(agent: AgentPubKeyB64, nickname: string) {
    const friend = this.find(agent);
    if (friend && friend.nickname !== nickname) this.put({ ...friend, nickname });
  }

  async receive(from: AgentPubKeyB64, message: FriendMessage) {
    if (message.type === 'unfriend') {
      this.dropRequest(from);
      const { friends } = this.deps.saved();
      if (this.find(from)) this.deps.save({ friends: friends.filter((f) => f.agent !== from) });
      return;
    }
    const { nickname, sure, code } = message;
    const friend = this.find(from);
    const asked = this.askedWith(from, code);
    if (friend || asked) {
      const confirmed = friend?.claim?.code === code ? friend?.claim : undefined;
      const partyKey = (asked ?? confirmed)?.partyKey ?? friend?.partyKey;
      this.dropRequest(from);
      // An answer without my code comes from somebody who is not that party member.
      const claim = sure || confirmed ? undefined : friend?.claim;
      this.put({ agent: from, nickname, partyKey, claim, state: 'friends' });
      if (!sure) await this.answer(from, asked?.code);
      return;
    }
    // An answer to a list that I am no longer keeping is not a new request.
    if (sure) return;
    if (this.declined.has(from)) {
      await this.deps.send({ type: 'unfriend' }, from);
      return;
    }
    this.ask({ agent: from, nickname });
  }

  /** A member of one of my parties asks. `partyKey` is vouched for by the party's network. */
  async receiveInParty(partyKey: AgentPubKeyB64, { lobbyKey, nickname, code }: PartyFriendAsk) {
    const friend = this.find(lobbyKey);
    const claim = { code, partyKey };
    if (friend) {
      this.put({ ...friend, claim });
      await this.tell(lobbyKey);
    } else if (!this.declined.has(lobbyKey)) {
      this.ask({ agent: lobbyKey, nickname, claim });
    }
  }

  /** The party member whom I gave this code, unless another player used it already. */
  private askedWith(from: AgentPubKeyB64, code: string | undefined): PartyClaim | undefined {
    const { friends, friendCodes } = this.deps.saved();
    const asked = friendCodes.find((c) => c.code === code);
    const taken = friends.some((f) => f.partyKey === asked?.partyKey && f.agent !== from);
    return asked && !taken ? asked : undefined;
  }

  private ask(request: FriendRequest) {
    const requests = this.deps.requests();
    const others = requests.filter((r) => r.agent !== request.agent);
    const isNew = others.length === requests.length;
    if (isNew && requests.length >= MAX_REQUESTS) return;
    // A request from a party says more than one from the lobby.
    if (!isNew && !request.claim) return;
    this.deps.setRequests([...others, request]);
    if (isNew) this.deps.onRequest(request);
  }

  private async tell(agent: AgentPubKeyB64) {
    const friend = this.find(agent);
    if (!friend) return;
    const { state, claim } = friend;
    const sure = state === 'friends' && !claim;
    await this.sendFriend(agent, sure, claim?.code);
  }

  /** Always sure, so that no answer follows. Returns their code to confirm that I gave it. */
  private answer(agent: AgentPubKeyB64, code: string | undefined) {
    return this.sendFriend(agent, true, code);
  }

  private sendFriend(agent: AgentPubKeyB64, sure: boolean, code: string | undefined) {
    return this.deps.send({ type: 'friend', nickname: this.deps.nickname(), sure, code }, agent);
  }

  private put(friend: Friend) {
    const { friends, unfriended } = this.deps.saved();
    const known = friends.some((f) => f.agent === friend.agent);
    this.declined.delete(friend.agent);
    this.deps.save({
      friends: known
        ? friends.map((f) => (f.agent === friend.agent ? friend : f))
        : [...friends, friend],
      unfriended: unfriended.filter((a) => a !== friend.agent),
    });
  }

  private dropRequest(agent: AgentPubKeyB64) {
    const requests = this.deps.requests();
    if (requests.some((r) => r.agent === agent)) {
      this.deps.setRequests(requests.filter((r) => r.agent !== agent));
    }
  }
}
