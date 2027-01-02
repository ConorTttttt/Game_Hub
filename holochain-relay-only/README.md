# Holochain that hides IP addresses

Holochain connects players directly where it can, and then each can find out the other's IP
address. `kitsune2-relay-only.patch` adds a setting to kitsune2, its network layer:
`network.advanced.irohTransport.relayOnly`. With it, all traffic of the conductor goes through the
relay, for every network it is in. The relay still sees the addresses, and without the relay nobody
connects. LAN discovery is off meanwhile, because it announces addresses.

Game Hub does not ship this Holochain. That was decided on 2 January 2027, so this is kept only in
case it is wanted later. The workflow `build-relay-only-holochain`, started by hand, builds it for
all platforms and keeps the files as artifacts of the run. It makes no release. GitHub offers it
to start once it is on `main`.

## To ship it

1. Publish the artifacts as a release, with a tag of their own.
2. In `holochain-checksums.json`, point `binarySources.holochain` at that release and put in the
   checksums.
3. In `moss.config.json`, set `"relayOnlyHolochain": true`. Game Hub then writes the setting as the
   player chose it and tells players that their address is hidden.

It is the Holochain that Game Hub ships today plus the patch. The wire format is the same, so
players with and without it meet. Whoever has it is hidden from both. At each update of Holochain,
change the two commits in the workflow and build again.
