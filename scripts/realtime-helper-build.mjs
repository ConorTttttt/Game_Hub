/** The file name of the helper, as findRealtimeHelper in src/main/realtime/wireUp.ts expects it. */
export function realtimeHelperName(platform) {
  return platform === 'win32' ? 'realtime-helper.exe' : 'realtime-helper';
}

/**
 * The Rust target to build for, or undefined for the one of the machine. The Intel
 * build for macOS runs an x64 node on an Apple silicon Mac, so there the
 * architecture of node says which installer is being made.
 */
export function realtimeHelperTarget(platform, arch) {
  if (platform !== 'darwin') return undefined;
  return arch === 'x64' ? 'x86_64-apple-darwin' : 'aarch64-apple-darwin';
}
