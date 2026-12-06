import { useEffect, useReducer, useRef, useState } from 'react'

import { parseColor, splitColors, toHex, renderNoise } from './noise.js'

const PRESETS = {
  Ocean: ['#03162f', '#0b5a8a', '#2fb3c9', '#e8f7f0'],
  Ember: ['#1a0505', '#7a1410', '#e8590c', '#ffd166'],
  Moss: ['#0f1d12', '#2f5d3a', '#8aa656', '#efe9c9'],
  Mono: ['#000000', '#ffffff'],
}

const PARAMS = [
  { k: 'octaves', label: 'Octaves', min: 1, max: 10, step: 1 },
  { k: 'scale', label: 'Scale', min: 1, max: 64, step: 0.5 },
  { k: 'persistence', label: 'Persistence', min: 0.1, max: 0.9, step: 0.01 },
  { k: 'lacunarity', label: 'Lacunarity', min: 1.2, max: 4, step: 0.05 },
  { k: 'contrast', label: 'Contrast', min: 0.5, max: 3, step: 0.05 },
  { k: 'steps', label: 'Color steps (0 = smooth)', min: 0, max: 16, step: 1 },
  { k: 'offsetX', label: 'Offset X', min: -20, max: 20, step: 0.1 },
  { k: 'offsetY', label: 'Offset Y', min: -20, max: 20, step: 0.1 },
  { k: 'res', label: 'Resolution (px)', min: 64, max: 2048, step: 64 },
]

let nextId = 1
const makeStops = (colors) =>
  colors.map((color, i) => ({ id: nextId++, color, pos: Math.round((i / (colors.length - 1)) * 100) }))

const createDesign = () => ({
  stops: makeStops(PRESETS.Ocean),
  seed: 1337,
  p: {
    octaves: 5, scale: 6, persistence: 0.5, lacunarity: 2, contrast: 1.2,
    steps: 0, offsetX: 0, offsetY: 0, res: 512,
  },
  corners: { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 },
  cut: {
    corner: null,
    handle1: { x: 0.33, y: 0.25 },
    handle2: { x: 0.66, y: 0.25 },
  },
})

function historyReducer(state, action) {
  if (action.type === 'change') {
    const present = action.update(state.present)
    if (present === state.present) return state
    return { present, past: [...state.past, state.present].slice(-50) }
  }
  if (action.type === 'undo' && state.past.length) {
    return { present: state.past[state.past.length - 1], past: state.past.slice(0, -1) }
  }
  return state
}

function StopRow({ stop, canRemove, onChange, onRemove }) {
  const [draft, setDraft] = useState(stop.color)
  useEffect(() => setDraft(stop.color), [stop.color])
  const rgb = parseColor(draft)
  const commit = () => (rgb ? onChange({ color: draft.trim() }) : setDraft(stop.color))
  const current = parseColor(stop.color)
  return (
    <div className="stop">
      <input
        type="color"
        value={current ? toHex(current) : '#000000'}
        onChange={(e) => onChange({ color: e.target.value })}
        aria-label="Pick color"
      />
      <input
        type="text"
        className={rgb ? '' : 'bad'}
        value={draft}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        aria-label="Color value (hex, name, rgb, hsl)"
      />
      <input
        type="range" min="0" max="100" value={stop.pos}
        onChange={(e) => onChange({ pos: Number(e.target.value) })}
        aria-label="Position on gradient"
      />
      <input
        type="number" min="0" max="100" value={stop.pos}
        onChange={(e) => onChange({ pos: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
        aria-label="Position percent"
      />
      <button className="x" disabled={!canRemove} onClick={onRemove} aria-label="Remove color">×</button>
    </div>
  )
}


function App() {
  const canvasRef = useRef(null)
  const [draggingHandle, setDraggingHandle] = useState(null)
  const [history, dispatch] = useReducer(historyReducer, null, () => ({
    present: createDesign(),
    past: [],
  }))
  const { stops, seed, p, corners, cut } = history.present
  const [paste, setPaste] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const id = requestAnimationFrame(() => renderNoise(canvasRef.current, { ...p, seed }, stops, corners, cut))
    return () => cancelAnimationFrame(id)
  }, [p, seed, stops, corners, cut])

  const sorted = [...stops].sort((a, b) => a.pos - b.pos)
  const gradient = `linear-gradient(90deg, ${sorted.map((s) => `${s.color} ${s.pos}%`).join(', ')})`
  const change = (update) => dispatch({ type: 'change', update })
  const undo = () => dispatch({ type: 'undo' })

  const update = (id, patch) => change((design) => ({
    ...design,
    stops: design.stops.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  }))
  const remove = (id) => change((design) => (
    design.stops.length > 2
      ? { ...design, stops: design.stops.filter((s) => s.id !== id) }
      : design
  ))

  const addColor = () => {
    let bi = 0, bg = -1
    for (let k = 0; k < sorted.length - 1; k++) {
      const g = sorted[k + 1].pos - sorted[k].pos
      if (g > bg) { bg = g; bi = k }
    }
    const a = parseColor(sorted[bi].color) || [0, 0, 0]
    const b = parseColor(sorted[bi + 1].color) || [0, 0, 0]
    const mid = toHex(a.map((v, i) => Math.round((v + b[i]) / 2)))
    const stop = { id: nextId++, color: mid, pos: Math.round((sorted[bi].pos + sorted[bi + 1].pos) / 2) }
    change((design) => ({ ...design, stops: [...design.stops, stop] }))
  }

  const applyPaste = () => {
    const tokens = splitColors(paste)
    const bad = tokens.filter((t) => !parseColor(t))
    if (bad.length) return setMsg(`Couldn't read: ${bad.join(', ')}`)
    if (tokens.length < 2) return setMsg('Enter at least two colors.')
    setMsg('')
    const stops = makeStops(tokens)
    change((design) => ({ ...design, stops }))
    setPaste('')
  }

  const download = () => {
    canvasRef.current.toBlob((blob) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `perlin-${seed}.png`
      a.click()
      URL.revokeObjectURL(a.href)
    })
  }

  const selectCornerCut = (corner) => {
    const handles = {
      topLeft: [{ x: 0.67, y: 0.33 }, { x: 0.33, y: 0.67 }],
      topRight: [{ x: 0.33, y: 0.33 }, { x: 0.67, y: 0.67 }],
      bottomRight: [{ x: 0.67, y: 0.33 }, { x: 0.33, y: 0.67 }],
      bottomLeft: [{ x: 0.33, y: 0.33 }, { x: 0.67, y: 0.67 }],
    }
    const [handle1, handle2] = handles[corner]
    change((design) => ({ ...design, cut: { corner, handle1, handle2 } }))
  }

  const moveCutHandle = (event) => {
    if (!draggingHandle) return
    const rect = canvasRef.current.getBoundingClientRect()
    const point = {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    }
    change((design) => ({
      ...design,
      cut: { ...design.cut, [draggingHandle]: point },
    }))
  }

  return (
    <div className="app">
      <div
        className="stage cut-stage"
        onPointerMove={moveCutHandle}
        onPointerUp={() => setDraggingHandle(null)}
        onPointerLeave={() => setDraggingHandle(null)}
      >
        <canvas
          ref={canvasRef} width={512} height={512}
          style={cut.corner ? undefined : { borderRadius: `${corners.topLeft}% ${corners.topRight}% ${corners.bottomRight}% ${corners.bottomLeft}%` }}
        />
        {cut.corner && (
          <svg className="cut-editor" viewBox="0 0 100 100" aria-label="Bezier cut editor">
            <path
              d={cut.corner === 'topLeft'
                ? `M 100 0 C ${cut.handle1.x * 100} ${cut.handle1.y * 100}, ${cut.handle2.x * 100} ${cut.handle2.y * 100}, 0 100`
                : cut.corner === 'topRight'
                  ? `M 0 0 C ${cut.handle1.x * 100} ${cut.handle1.y * 100}, ${cut.handle2.x * 100} ${cut.handle2.y * 100}, 100 100`
                  : cut.corner === 'bottomRight'
                    ? `M 0 100 C ${cut.handle1.x * 100} ${cut.handle1.y * 100}, ${cut.handle2.x * 100} ${cut.handle2.y * 100}, 100 0`
                    : `M 100 100 C ${cut.handle1.x * 100} ${cut.handle1.y * 100}, ${cut.handle2.x * 100} ${cut.handle2.y * 100}, 0 0`}
            />
            <circle
              cx={cut.handle1.x * 100} cy={cut.handle1.y * 100} r="1.8"
              onPointerDown={(event) => {
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                setDraggingHandle('handle1')
              }}
            />
            <circle
              cx={cut.handle2.x * 100} cy={cut.handle2.y * 100} r="1.8"
              onPointerDown={(event) => {
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                setDraggingHandle('handle2')
              }}
            />
          </svg>
        )}
      </div>

      <aside className="side">
        <div className="heading">
          <h1>Perlin noise maker</h1>
          <button onClick={undo} disabled={!history.past.length} aria-label="Undo last change">↶ Undo</button>
        </div>

        <section>
          <h2>Colors</h2>
          <div className="bar" style={{ background: gradient }} />
          <div className="stops">
            {stops.map((s) => (
              <StopRow
                key={s.id} stop={s} canRemove={stops.length > 2}
                onChange={(patch) => update(s.id, patch)} onRemove={() => remove(s.id)}
              />
            ))}
          </div>
          <div className="row">
            <button className="primary" onClick={addColor}>Add color</button>
            <button onClick={() => change((design) => ({
              ...design,
              stops: design.stops.map((s) => ({ ...s, pos: 100 - s.pos })),
            }))}>Reverse</button>
            {Object.entries(PRESETS).map(([name, cols]) => (
              <button key={name} onClick={() => {
                const stops = makeStops(cols)
                change((design) => ({ ...design, stops }))
              }}>{name}</button>
            ))}
          </div>
          <label className="hint" htmlFor="paste">Paste a list of colors (any format)</label>
          <textarea
            id="paste" rows={2} value={paste} onChange={(e) => setPaste(e.target.value)}
            placeholder="#ff0044, orange, rgb(20,40,60), hsl(200 80% 50%)"
          />
          <div className="row"><button className="primary" onClick={applyPaste}>Use these colors</button></div>
          <div className="hint" role="status">{msg}</div>
        </section>

        <section>
          <h2>Tile corners</h2>
          {Object.entries({
            topLeft: 'Top left',
            topRight: 'Top right',
            bottomRight: 'Bottom right',
            bottomLeft: 'Bottom left',
          }).map(([corner, label]) => (
            <div className="ctl" key={corner}>
              <label htmlFor={`corner-${corner}`}>{label}</label>
              <input
                id={`corner-${corner}`} type="range" min="0" max="50" step="1" value={corners[corner]}
                onChange={(e) => {
                  const radius = Number(e.target.value)
                  change((design) => ({ ...design, corners: { ...design.corners, [corner]: radius } }))
                }}
              />
              <output>{corners[corner]}%</output>
            </div>
          ))}
          <div className="hint">A radius above 0 clips that corner; the noise stays in place.</div>
        </section>

        <section>
          <h2>Clip a corner</h2>
          <div className="row">
            {[['topLeft', 'Top left'], ['topRight', 'Top right'], ['bottomRight', 'Bottom right'], ['bottomLeft', 'Bottom left']].map(([corner, label]) => (
              <button
                key={corner}
                className={cut.corner === corner ? 'primary' : ''}
                onClick={() => selectCornerCut(corner)}
              >
                {label}
              </button>
            ))}
          </div>
          {cut.corner && (
            <>
              <div className="row">
                <button onClick={() => selectCornerCut(cut.corner)}>Reset curve</button>
                <button onClick={() => change((design) => ({
                  ...design,
                  cut: { corner: null, handle1: design.cut.handle1, handle2: design.cut.handle2 },
                }))}>Remove cut</button>
              </div>
              <div className="hint">The selected corner is removed. Drag the handles to shape the line between its neighboring corners; the image has three sides.</div>
            </>
          )}
        </section>

        <section>
          <h2>Noise</h2>
          <div className="ctl">
            <label htmlFor="seed">Seed</label>
            <input id="seed" type="number" value={seed} onChange={(e) => {
              const seed = parseInt(e.target.value, 10) || 0
              change((design) => ({ ...design, seed }))
            }} />
            <button onClick={() => {
              const seed = Math.floor(Math.random() * 99999)
              change((design) => ({ ...design, seed }))
            }}>Randomize</button>
          </div>
          {PARAMS.map(({ k, label, min, max, step }) => (
            <div className="ctl" key={k}>
              <label htmlFor={k}>{label}</label>
              <input
                id={k} type="range" min={min} max={max} step={step} value={p[k]}
                onChange={(e) => {
                  const value = Number(e.target.value)
                  change((design) => ({ ...design, p: { ...design.p, [k]: value } }))
                }}
              />
              <output>{p[k]}</output>
            </div>
          ))}
          <div className="row"><button className="primary" onClick={download}>Download PNG</button></div>
        </section>
      </aside>
    </div>
  )
}

export default App
