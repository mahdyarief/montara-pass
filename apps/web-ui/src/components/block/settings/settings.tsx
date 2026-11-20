import { COMMUNITY } from '@montara-pass/shared/constants/edition'

import Folders from './folders'
import SettingsFrame from './frame'
import Shared from './shared'
import Transfer from './transfer'

/** Settings, on its General tab: how the vault is organised, what is shared, and moving it. */
export default function Settings() {
  return (
    <SettingsFrame>
      <Folders />
      {!COMMUNITY && <Shared />}
      <Transfer />
    </SettingsFrame>
  )
}
