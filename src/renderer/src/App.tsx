import { useEffect, useState } from 'react'

/** 디자인을 고르기 전까지 쓰는 임시 화면 */
export function App() {
  const [version, setVersion] = useState('')
  useEffect(() => {
    void window.garage.appVersion().then(setVersion)
  }, [])
  return <h1>AI Garage {version}</h1>
}
