import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'crypto';
import fs from 'fs';
import path from 'path';

/** Keeps a signature for a match from passing as a signature for anything else. */
const PURPOSE = 'game-hub-match-1\n';

const signed = (text: string) => Buffer.from(PURPOSE + text);

/** Writes all of the content or nothing, so that a crash leaves the old file in place. */
function writeWhole(file: string, content: string, mode?: number) {
  const draft = `${file}.new`;
  fs.writeFileSync(draft, content, { mode });
  fs.renameSync(draft, file);
}

/**
 * The matches of this player and the key that signs their results, in the profile folder.
 * The key is used for nothing else, so showing results to somebody never reveals a key
 * that the player has elsewhere.
 */
export class MatchFiles {
  private readonly keyFile: string;
  private readonly historyFile: string;
  private privateKey: KeyObject | undefined;

  constructor(folder: string) {
    this.keyFile = path.join(folder, 'match-key.pem');
    this.historyFile = path.join(folder, 'matches.json');
  }

  private key(): KeyObject {
    if (this.privateKey) return this.privateKey;
    if (!fs.existsSync(this.keyFile)) {
      const { privateKey } = generateKeyPairSync('ed25519');
      const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      writeWhole(this.keyFile, pem, 0o600);
    }
    this.privateKey = createPrivateKey(fs.readFileSync(this.keyFile));
    return this.privateKey;
  }

  /** The public key, as the `x` of a JSON Web Key. */
  publicKey(): string {
    return createPublicKey(this.key()).export({ format: 'jwk' }).x!;
  }

  sign(text: string): string {
    return sign(null, signed(text), this.key()).toString('base64url');
  }

  /** False for a wrong signature and for a key or signature that is malformed. */
  static verify(text: string, signature: string, publicKey: string): boolean {
    try {
      const key = createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: publicKey },
        format: 'jwk',
      });
      return verify(null, signed(text), key, Buffer.from(signature, 'base64url'));
    } catch {
      return false;
    }
  }

  /** The saved history as JSON. A file that is not JSON is put aside, not overwritten. */
  load(): string | undefined {
    if (!fs.existsSync(this.historyFile)) return undefined;
    const content = fs.readFileSync(this.historyFile, 'utf8');
    try {
      JSON.parse(content);
      return content;
    } catch {
      fs.renameSync(this.historyFile, `${this.historyFile}.damaged-${Date.now()}`);
      return undefined;
    }
  }

  save(history: string) {
    writeWhole(this.historyFile, history);
  }
}
