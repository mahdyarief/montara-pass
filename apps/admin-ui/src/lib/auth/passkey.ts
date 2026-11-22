import { getPasskey, passkeyCancelled, passkeysSupported } from '@montara-pass/shared/auth/passkey'

import { axiosErrorMessage } from '../api/axios-error'
import { services } from '../api/services'
import { startSession } from './email-auth'

export { passkeyCancelled, passkeysSupported }

// Passkeys that sign in to the account. The admin holds no vault, so none is
// asked for PRF: a passkey added here signs in only, and unlocking the vault
// stays with the master password in the web app.

/** Add a passkey to the account; the account password guards it on the server. */
export async function addPasskey(name: string, password: string) {
  const { ceremony, options } = (await services.passkeys.registerBegin(password)).data.data
  const credential = (await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
      options.publicKey as unknown as PublicKeyCredentialCreationOptionsJSON
    ),
  })) as PublicKeyCredential | null
  if (!credential) throw new DOMException('No passkey was made', 'NotAllowedError')
  return (
    await services.passkeys.registerFinish({ ceremony, name, credential: credential.toJSON() })
  ).data.data
}

/**
 * Sign in with a passkey. The passkey names the account, so nothing is
 * typed. Anyone but a super user is signed out again. Throws a DOMException
 * NotAllowedError when the user dismisses the prompt.
 */
export async function signInWithPasskey() {
  let data
  try {
    const { ceremony, options } = (await services.auth.passkeyOptions()).data
    const { credential } = await getPasskey(options)
    data = (await services.auth.passkeySignIn({ ceremony, credential })).data
  } catch (error) {
    if (error instanceof DOMException) throw error
    throw new Error(axiosErrorMessage(error))
  }
  await startSession(data)
}

/**
 * Answer the TOTP step with one of the account's passkeys instead of a code.
 * totpToken is the pending sign-in's; an OIDC sign-in has none, the API reads
 * its cookie. Anyone but a super user is signed out again. Throws a
 * DOMException NotAllowedError when the user dismisses the prompt.
 */
export async function verifyWithPasskey(totpToken?: string) {
  let data
  try {
    const { ceremony, options } = (await services.auth.passkeySecondFactorOptions(totpToken)).data
    const { credential } = await getPasskey(options)
    data = (await services.auth.passkeySecondFactorVerify(totpToken, { ceremony, credential })).data
  } catch (error) {
    if (error instanceof DOMException) throw error
    throw new Error(axiosErrorMessage(error))
  }
  await startSession(data)
}
