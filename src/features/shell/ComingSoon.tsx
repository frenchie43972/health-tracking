export function ComingSoon({
  title,
  milestone,
  blurb,
}: {
  title: string
  milestone: string
  blurb: string
}) {
  return (
    <section>
      <h1>{title}</h1>
      <div className="card muted">
        <p>{blurb}</p>
        <p className="small">Planned for {milestone} (see docs/ROADMAP.md).</p>
      </div>
    </section>
  )
}
