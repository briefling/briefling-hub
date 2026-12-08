// Secrets handed to an agent (« Secret » button of the composer), end to end encrypted.
//
// The agent's plugin holds a P-256 key pair in memory (new at every gateway start) and reports the public key at
// subscribe. A trusted human's browser encrypts the value for that key (WebCrypto, no library):
//   shared = ECDH(ephemeral private, agent public)                      (32 bytes, x coordinate)
//   key    = HKDF-SHA256(shared, salt = epk || agent public, info = SECRET_INFO, 32 bytes)
//   ct     = AES-256-GCM(key, iv (12 random bytes), value UTF-8, aad = secretAad(...))   (tag appended, WebCrypto layout)
// epk, iv, ct and keys travel as base64url without padding. The hub relays the ciphertext to the live connections of
// the instance holding that key and stores nothing of it: only a line « X shared NAME with agent » (name, kind,
// status). The AAD binds the ciphertext to its space, thread, agent, name and kind: a hub that relabels it makes the
// decryption fail. The plugin decrypts, writes the value outside the conversation and tells the agent where it is.

export const SECRET_KINDS = ['password', 'api_key', 'private_key', 'totp'] as const;
export type SecretKind = typeof SECRET_KINDS[number];
export const SECRET_INFO = 'briefling-secret-v1';
/** Name of a secret: also its file name on the agent side and a natural env var name. */
export const SECRET_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** Value bound (UTF-8 bytes): a PEM private key fits, the frame stays far under the WebSocket limit. */
export const SECRET_VALUE_MAX = 8192;
/** Uncompressed P-256 point (65 bytes, first byte 0x04) in base64url: 87 characters starting with « B ». */
export const SECRET_KEY_RE = /^B[A-Za-z0-9_-]{86}$/;
/** 12-byte GCM nonce in base64url. */
export const SECRET_IV_RE = /^[A-Za-z0-9_-]{16}$/;
/** Ciphertext + 16-byte tag in base64url, bounded by SECRET_VALUE_MAX. */
export const SECRET_CT_MAX = Math.ceil((SECRET_VALUE_MAX + 16) * 4 / 3);
export const SECRET_CT_RE = /^[A-Za-z0-9_-]+$/;

/** Status of the line in the thread: relayed, written on the agent side, or refused there (stale key, store error).
 *  An offer (agent → human, `to` set): offered, then revealed once, or expired (24 h, gateway restarted, lost). */
export type SecretStatus = 'sent' | 'received' | 'failed' | 'offered' | 'revealed' | 'expired';
/** `Message.secret`: the line « by shared name with agent », never the value. An offer has `to` (the human who may
 *  reveal it) and `key` (the agent's public key when it offered: the instance that holds the value); `by` = the agent. */
export interface SecretLine { name: string; kind: SecretKind | 'file'; agent: string; by: string; status: SecretStatus; to?: string; key?: string; file?: string }

export const isSecretKind = (x: unknown): x is SecretKind => typeof x === 'string' && (SECRET_KINDS as readonly string[]).includes(x);

/** Additional data of the AES-GCM encryption (same string on both sides). */
export function secretAad(space: string, thread: string, agent: string, name: string, kind: SecretKind): string {
  return [SECRET_INFO, space, thread, agent, name, kind].join('\n');
}

// Secret offered by an agent to a human (tool `secret_offer`, hub/src/secretoffer.ts), the same scheme the other way:
// the plugin reads the value from a file of the agent's terminal (never an argument, so never in the model's context),
// keeps it in memory (24 h at most) and posts a line « agent offers NAME to X ». Only X may reveal it, once: X's
// browser makes an ephemeral P-256 pair and sends its public key (`epk`); the hub relays it to the instance that holds
// the value (`key` of the line), which encrypts for it and forgets the value:
//   shared = ECDH(agent private, epk)            key = HKDF-SHA256(shared, salt = epk || agent public, info = SECRET_OFFER_INFO)
//   ct     = AES-256-GCM(key, iv, value, aad = secretOfferAad(...))
// Another info string than SECRET_INFO: a sealed offer replayed to the agent as a `secret.deliver` cannot open. The
// AAD also binds the line's message id. Limit: the hub relays `epk`, so a compromised hub could substitute its own.
export const SECRET_OFFER_INFO = 'briefling-secret-offer-v1';

/** What an agent may offer: the four kinds, or a whole file (bytes, downloaded under its name `file`). */
export const SECRET_OFFER_KINDS = [...SECRET_KINDS, 'file'] as const;
export type SecretOfferKind = typeof SECRET_OFFER_KINDS[number];
export const isSecretOfferKind = (x: unknown): x is SecretOfferKind => typeof x === 'string' && (SECRET_OFFER_KINDS as readonly string[]).includes(x);
/** A file offer (keystore .jks, .p12, kubeconfig…): raw bytes, 20 KB at most so `secretoffer.sealed` (base64url
 *  ciphertext ~27 KB) stays under API Gateway's 32 KB WebSocket frame. */
export const SECRET_FILE_MAX = 20480;
export const SECRET_FILE_CT_MAX = Math.ceil((SECRET_FILE_MAX + 16) * 4 / 3);
/** Download name of a file offer: no path, no leading dot, no control or shell-special character. */
export const SECRET_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** AAD of an offer; a file's download name is bound too (a hub renaming keystore.jks to x.exe breaks the opening). */
export function secretOfferAad(space: string, thread: string, msg: string, agent: string, name: string, kind: SecretOfferKind, file?: string): string {
  return [SECRET_OFFER_INFO, space, thread, msg, agent, name, kind, ...(kind === 'file' ? [file ?? ''] : [])].join('\n');
}
