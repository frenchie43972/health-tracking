import { ApiKeysSection } from './ApiKeysSection'
import { BackupSection } from './BackupSection'
import { ModelsSection } from './ModelsSection'
import { TargetsSection } from './TargetsSection'

export function SettingsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <TargetsSection />
      <ApiKeysSection />
      <BackupSection />
      <details className="advanced">
        <summary>Advanced</summary>
        <ModelsSection />
      </details>
    </section>
  )
}
