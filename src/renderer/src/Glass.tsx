import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

/** 두툼한 유리의 가장자리가 뒤의 것을 얼마나 어느 쪽으로 밀어 보이는지 그린 그림. 가운데는 평평해서 글자가 그대로 보인다. */
function edgeMap(width: number, height: number, bevel: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return ''
  const image = context.createImageData(width, height)
  const radius = Math.min(width, height) / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // 알약 모양의 뼈대에서 이 점까지의 방향과 거리
      const dx = x + 0.5 - Math.min(Math.max(x + 0.5, radius), width - radius)
      const dy = y + 0.5 - Math.min(Math.max(y + 0.5, radius), height - radius)
      const distance = Math.hypot(dx, dy)
      const bend = Math.min(1, Math.max(0, 1 - (radius - distance) / bevel)) ** 2
      const at = (y * width + x) * 4
      image.data[at] = 128 - (distance ? dx / distance : 0) * bend * 127
      image.data[at + 1] = 128 - (distance ? dy / distance : 0) * bend * 127
      image.data[at + 2] = 128
      image.data[at + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

interface LensProps {
  id: string
  width: number
  height: number
  bevel: number
  /** 가장자리가 뒤의 것을 옮기는 최대 거리(px) */
  shift: number
  /** 작은 유리에서 꺾인 곳이 계단처럼 보이지 않게 한다. 글자를 덮는 유리에는 쓰지 않는다. */
  soften?: number
}

/** `backdrop-filter`로 쓰는 굴절. 색마다 조금씩 다르게 꺾여 테두리에 무지개빛이 생긴다. */
function Lens({ id, width, height, bevel, shift, soften }: LensProps) {
  const map = useMemo(() => edgeMap(width, height, bevel), [width, height, bevel])
  const only = (row: number) => [0, 1, 2, 3].map((r) => [0, 1, 2, 3, 4].map((c) => (r === c && (r === row || r === 3) ? 1 : 0)).join(' ')).join(' ')
  return (
    <svg className="defs" aria-hidden="true">
      <filter id={id} filterUnits="userSpaceOnUse" x="0" y="0" width={width} height={height} colorInterpolationFilters="sRGB">
        <feImage href={map} x="0" y="0" width={width} height={height} preserveAspectRatio="none" result="map" />
        {[1, 0.8, 0.6].map((share, color) => (
          <Fragment key={color}>
            <feDisplacementMap in="SourceGraphic" in2="map" scale={shift * 2 * share} xChannelSelector="R" yChannelSelector="G" result={`bent${color}`} />
            <feColorMatrix in={`bent${color}`} values={only(color)} result={`color${color}`} />
          </Fragment>
        ))}
        <feBlend in="color0" in2="color1" mode="screen" result="two" />
        <feBlend in="two" in2="color2" mode="screen" />
        {soften && <feGaussianBlur stdDeviation={soften} />}
      </filter>
    </svg>
  )
}

/** 이름 옆의 둥근 유리. styles.css의 크기와 맞춘다. */
export const DiscLens = () => <Lens id="lens-disc" width={26} height={26} bevel={10} shift={9} soften={0.5} />

/** 부모 안에서 지금 고른 버튼 위로 미끄러지는 유리 알약. `at`이 바뀌면 자리를 다시 잰다. */
export function GlassMark({ at }: { at: string }) {
  const id = useId()
  const mark = useRef<HTMLSpanElement>(null)
  const [box, setBox] = useState<{ x: number; y: number; width: number; height: number }>()
  useLayoutEffect(() => {
    const parent = mark.current!.parentElement!
    const measure = () => {
      const target = parent.querySelector<HTMLElement>('[aria-current], [aria-pressed="true"]')
      if (target?.offsetWidth) setBox({ x: target.offsetLeft, y: target.offsetTop, width: target.offsetWidth, height: target.offsetHeight })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [at])
  return (
    <>
      {/* 굴절이 글자에 닿으면 얼룩져 보이므로 글자 위아래의 빈 곳(7px)까지만 둔다. */}
      {box && <Lens id={id} width={box.width} height={box.height} bevel={7} shift={6} />}
      <span
        ref={mark}
        className="glass mark"
        aria-hidden="true"
        hidden={!box}
        style={box && { width: box.width, height: box.height, transform: `translate(${box.x}px, ${box.y}px)`, backdropFilter: `url("#${id}")` }}
      />
    </>
  )
}
