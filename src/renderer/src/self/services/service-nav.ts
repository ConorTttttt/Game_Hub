import type { ServiceDescription } from '@theweave/api';

/** Moss's own mDNS discovery. It has no entry in the service registry because no tool calls it. */
export const LOCAL_NETWORK_ID = 'local-network';

/** Whether other players are kept from learning my IP address. Game Hub's own, like the one above. */
export const HIDE_ADDRESS_ID = 'hide-address';

/** The order the Services dialog lists the services it knows about. */
const KNOWN_ORDER = ['asr', 'audio-sources', 'relay', 'membrane', 'realtime'];

export type ServiceNavEntry = { id: string; enabled: boolean };

/**
 * The entries of the Services dialog's left list: the registry's services in
 * a fixed order, any other registry service after them by id, and Game Hub's
 * own two last. Those are undefined until their saved state is read.
 */
export function serviceNav(
  described: ServiceDescription[],
  lanEnabled: boolean | undefined,
  hideAddress: boolean | undefined,
): ServiceNavEntry[] {
  const rank = (id: string) => {
    const i = KNOWN_ORDER.indexOf(id);
    return i === -1 ? KNOWN_ORDER.length : i;
  };
  const registry = [...described]
    .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))
    .map((d): ServiceNavEntry => ({ id: d.id, enabled: d.enabled }));
  return [
    ...registry,
    { id: LOCAL_NETWORK_ID, enabled: lanEnabled ?? false },
    { id: HIDE_ADDRESS_ID, enabled: hideAddress ?? false },
  ];
}
