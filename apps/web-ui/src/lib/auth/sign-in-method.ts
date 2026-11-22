// How the current session was signed in, for the profile card. Nothing server
// side records it: the session only knows its tokens. It is stamped at each
// entry point — the password form, the Google button, the passkey button — so
// it survives the TOTP step and the provider redirect, and it is dropped with
// the tokens when the session ends.

export type SignInMethod = 'password' | 'google' | 'passkey'

const KEY = 'authSignInMethod'

export function setSignInMethod(method: SignInMethod) {
  localStorage.setItem(KEY, method)
}

export function getSignInMethod(): SignInMethod | null {
  const method = localStorage.getItem(KEY)
  return method === 'password' || method === 'google' || method === 'passkey' ? method : null
}

export function clearSignInMethod() {
  localStorage.removeItem(KEY)
}
