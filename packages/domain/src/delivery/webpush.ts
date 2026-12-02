import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  createSign,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

/** One phone that agreed to receive alerts. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Where tapping the alert goes. */
  url: string;
}

export type PushResult = 'sent' | 'gone' | 'failed';

/** Sends an alert to a phone's browser. */
export interface PushSender {
  /** False when no keys are set: alerts then go by SMS. */
  readonly available: boolean;
  /** The key a phone needs to subscribe. */
  readonly publicKey?: string;
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

/** Used when no keys are set, and in tests that do not care about alerts. */
export class NoPush implements PushSender {
  readonly available = false;
  send(): Promise<PushResult> {
    return Promise.resolve('failed');
  }
}

/** Keeps what it was asked to send, for tests. */
export class MemoryPush implements PushSender {
  readonly available = true;
  readonly publicKey = 'memory-key';
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  /** What to answer for an endpoint; anything else is sent. */
  results = new Map<string, PushResult>();
  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    const result = this.results.get(target.endpoint) ?? 'sent';
    if (result === 'sent') this.sent.push({ target, message });
    return Promise.resolve(result);
  }
}

const b64 = (value: Buffer) => value.toString('base64url');
const fromB64 = (value: string) => Buffer.from(value, 'base64url');

/**
 * Encrypts a message for a browser as RFC 8291 describes (aes128gcm), so only
 * that browser can read it. Exported so tests can read it back.
 */
export function encryptForBrowser(
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  plaintext: Buffer,
  fixed?: { salt?: Buffer; privateKey?: Buffer },
): Buffer {
  const userPublic = fromB64(target.p256dh);
  const authSecret = fromB64(target.auth);
  const ephemeral = createECDH('prime256v1');
  if (fixed?.privateKey) ephemeral.setPrivateKey(fixed.privateKey);
  else ephemeral.generateKeys();
  const serverPublic = ephemeral.getPublicKey();
  const shared = ephemeral.computeSecret(userPublic);

  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    userPublic,
    serverPublic,
  ]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const salt = fixed?.salt ?? randomBytes(16);
  const key = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      salt,
      Buffer.from('Content-Encoding: aes128gcm\0'),
      16,
    ),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );

  // One record: the message, then 0x02 to say it is the last.
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(serverPublic.length, 20);
  return Buffer.concat([header, serverPublic, body]);
}

/** The signed pass that tells the browser's service who is sending (RFC 8292). */
export function vapidToken(
  audience: string,
  subject: string,
  privateKey: Buffer,
  publicKey: Buffer,
  now: Date,
): string {
  const header = b64(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64(
    Buffer.from(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
        sub: subject,
      }),
    ),
  );
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: b64(privateKey),
      x: b64(publicKey.subarray(1, 33)),
      y: b64(publicKey.subarray(33, 65)),
    },
  });
  const signature = createSign('SHA256')
    .update(`${header}.${claims}`)
    .sign({ key, dsaEncoding: 'ieee-p1363' });
  return `${header}.${claims}.${b64(signature)}`;
}

/**
 * Web push with the standard protocol and only Node's own cryptography.
 * NOTE: tested against its own decryption, not yet against a real push
 * service; try it on a real phone before relying on it (P7-12).
 */
export class VapidPush implements PushSender {
  readonly available = true;

  constructor(
    readonly publicKey: string,
    private readonly privateKey: string,
    private readonly subject: string,
    private readonly send_: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    try {
      const url = new URL(target.endpoint);
      if (url.protocol !== 'https:') return 'failed';
      const token = vapidToken(
        url.origin,
        this.subject,
        fromB64(this.privateKey),
        fromB64(this.publicKey),
        this.now(),
      );
      const response = await this.send_(target.endpoint, {
        method: 'POST',
        headers: {
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '3600',
          Urgency: 'high',
          Authorization: `vapid t=${token}, k=${this.publicKey}`,
        },
        body: new Uint8Array(
          encryptForBrowser(target, Buffer.from(JSON.stringify(message))),
        ),
      });
      if (response.ok) return 'sent';
      // The phone no longer wants alerts (or the subscription ended).
      return response.status === 404 || response.status === 410
        ? 'gone'
        : 'failed';
    } catch {
      return 'failed';
    }
  }
}
