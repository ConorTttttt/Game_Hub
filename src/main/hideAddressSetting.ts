/**
 * Whether other players are kept from learning this computer's IP address
 * (Services > Hide my IP address). On unless the person switches it off.
 *
 * It lives in the profile's config directory because the main process enforces
 * it: games cannot read or change it, and the conductor needs it to start.
 */
import fs from 'fs';
import path from 'path';

const FILE_NAME = 'hide-address.json';

/** Anything but a clear "off" counts as on, so that a damaged file never exposes anybody. */
export function readHideAddressSetting(configDir: string): boolean {
  try {
    const text = fs.readFileSync(path.join(configDir, FILE_NAME), 'utf-8');
    return (JSON.parse(text) as { enabled?: unknown } | null)?.enabled !== false;
  } catch {
    return true;
  }
}

export function writeHideAddressSetting(configDir: string, enabled: boolean): void {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, FILE_NAME), JSON.stringify({ enabled }, null, 2), 'utf-8');
}
