/**
 * Stands in for Peerkit's Node.js transport in the bundle for game pages. The
 * names are those that `@peerkit/peerkit` imports.
 */
function unavailable(): never {
  throw new Error('Peerkit in Game Hub needs the party transport');
}

export {
  unavailable as createNode,
  unavailable as createRelay,
  unavailable as generateRelayCertificate,
};
