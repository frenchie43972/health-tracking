import { ApiKeysSection } from './ApiKeysSection'
import { BackupSection } from './BackupSection'
import { ModelsSection } from './ModelsSection'
import { ProfileSection } from './ProfileSection'

export function SettingsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <ApiKeysSection />
      <ProfileSection />
      <ModelsSection />
      <BackupSection />
    </section>
  )
}
