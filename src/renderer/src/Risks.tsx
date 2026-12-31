import type { Risk } from '../../shared/install'

export function Risks({ risks }: { risks: Risk[] }) {
  return risks.map((risk) =>
    risk.names.length === 0 ? (
      <p key={risk.label}>{risk.label}</p>
    ) : (
      <details key={risk.label} open={risk.names.length <= 8}>
        <summary>
          {risk.label} {risk.names.length}개
        </summary>
        <ul>
          {risk.names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </details>
    )
  )
}
