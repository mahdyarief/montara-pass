import { services } from '../api/services'

// Passkeys that sign in to the account. The admin holds no vault, so none is
// asked for PRF: a passkey added here signs in only, and unlocking the vault
// stays with the master password in the web app.

/** Whether this browser can make a passkey from the server's JSON options. */
export function passkeysSupported(): boolean {
  return typeof window.PublicKeyCredential?.parseCreationOptionsFromJSON === 'function'
}

/** The user dismissed the browser's passkey prompt, or it timed out. */
export function passkeyCancelled(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotAllowedError'
}

/** Add a passkey to the account; the account password guards it on the server. */
export async function addPasskey(name: string, password: string) {
  const { ceremony, options } = (await services.passkeys.registerBegin(password)).data.data
  const credential = (await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options.publicKey),
  })) as PublicKeyCredential | null
  if (!credential) throw new DOMException('No passkey was made', 'NotAllowedError')
  return (
    await services.passkeys.registerFinish({ ceremony, name, credential: credential.toJSON() })
  ).data.data
}
