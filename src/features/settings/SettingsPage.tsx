import { ApiKeysSection } from './ApiKeysSection'
import { BackupSection } from './BackupSection'
import { ImportSection } from './ImportSection'
import { ModelsSection } from './ModelsSection'
import { ProfileSection } from './ProfileSection'

export function SettingsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <ApiKeysSection />
      <ProfileSection />
      <ModelsSection />
      <ImportSection />
      <BackupSection />
    </section>
  )
}
