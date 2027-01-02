import { useEffect, useState } from 'react'
import { argumentsOf, runningKey, type Cli, type CliAction, type Running } from '../../shared/clis'
import { Confirm } from './Confirm'
import { CLI_ACTIONS, runningNames } from './view'

interface Props {
  cli: Cli
  action: CliAction
  /** 확인한 뒤에 새로 켜진 것이 있어 다시 묻는 것 */
  again?: Running[]
  /** `closing`은 닫아도 된다고 확인받은 것 */
  confirm(closing: string[]): void
  close(): void
}

/** 명령을 실행해도 되는지 묻는다. git을 업데이트할 때는 닫아야 하는 프로그램도 보여 준다. */
export function CliConfirm({ cli, action, again, confirm, close }: Props) {
  const checks = action === 'update' && cli.command === 'git'
  const [running, setRunning] = useState<Running[] | null>(again ?? (checks ? null : []))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!checks || again) return
    let shown = true
    window.garage.cliBlockers(cli.command).then(
      (found) => shown && setRunning(found),
      () => {
        if (!shown) return
        setFailed(true)
        setRunning([])
      }
    )
    return () => void (shown = false)
  }, [checks, again, cli.command])

  const target = cli.package!
  const closing = running !== null && running.length > 0
  return (
    <Confirm
      title={`${cli.command}: ${CLI_ACTIONS[action]}할까요?`}
      action={closing ? '닫고 업데이트' : CLI_ACTIONS[action]}
      danger={action === 'remove' || closing}
      disabled={running === null}
      close={close}
      confirm={() => confirm((running ?? []).map(runningKey))}
    >
      {running === null && <p role="status">{cli.command}을 쓰고 있는 프로그램을 확인하는 중입니다.</p>}
      {closing && (
        <>
          <p>{again ? '그사이 새로 켜진 것이 있어 아직 업데이트하지 않았습니다. ' : ''}업데이트하려면 아래 프로그램을 닫아야 합니다.</p>
          <ul className="running">
            {runningNames(running).map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <p className="warn">실행 중인 명령은 중간에 끊기고, 저장하지 않은 것은 사라집니다. 클로드가 일하고 있으면 끝난 뒤에 하세요.</p>
        </>
      )}
      <p>이 PC에서 아래 명령을 실행합니다. Windows가 관리자 권한을 물으면 직접 허락해야 합니다.</p>
      <pre>{[target.manager, ...argumentsOf(action, target)].join(' ')}</pre>
      <p>
        {action === 'remove'
          ? `휴지통에 남지 않으며, 다시 쓰려면 새로 설치해야 합니다.${cli.command === 'node' ? ' npm으로 설치한 프로그램도 함께 쓸 수 없게 됩니다.' : ''}`
          : target.manager === 'winget'
            ? `${action === 'update' && (!checks || failed) ? '그 프로그램을 쓰는 창은 먼저 닫으세요. ' : ''}진행하면 그 프로그램의 사용 조건에 동의하는 것입니다. 크기에 따라 몇 분 걸릴 수 있습니다.`
            : 'npm 패키지는 설치하면서 프로그램을 실행할 수 있습니다. 믿을 수 있는 것인지 확인하세요.'}
      </p>
    </Confirm>
  )
}
