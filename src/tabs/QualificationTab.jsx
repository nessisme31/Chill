import { useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from '../lib/supabase'

const DEFAULT_PUBLIC_APP_URL = 'https://chill-nu-pied.vercel.app'

function normalizePublicAppUrl(value) {
  const raw = String(value || '').trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/^VITE_PUBLIC_APP_URL\s*=\s*/i, '')
    .replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(raw)) return DEFAULT_PUBLIC_APP_URL
  if (/ton-url-publique-vercel\.app|example\.com|chill-bu278i4tz-effet-mer\.vercel\.app/i.test(raw)) return DEFAULT_PUBLIC_APP_URL
  try { return new URL(raw).origin } catch { return DEFAULT_PUBLIC_APP_URL }
}

const publicAppBaseUrl = () => {
  return normalizePublicAppUrl(import.meta.env.VITE_PUBLIC_APP_URL)
}

// Créer des paires de battles (impair → trio final)
function makePairs(arr) {
  if (arr.length === 0) return []
  const p = []
  if (arr.length % 2 === 0) {
    for (let i = 0; i < arr.length; i += 2) p.push([arr[i], arr[i+1]])
  } else {
    for (let i = 0; i < arr.length - 3; i += 2) p.push([arr[i], arr[i+1]])
    if (arr.length >= 3)
      p.push([arr[arr.length-3], arr[arr.length-2], arr[arr.length-1]])
    else if (arr.length === 1)
      p.push([arr[0]])
  }
  return p
}

function sortByCypher(crews, cypher) {
  return [...crews]
    .filter(c => c.cypher === cypher)
    .sort((a, b) => (parseInt(a.sticker?.slice(1)) || 0) - (parseInt(b.sticker?.slice(1)) || 0))
}

function orderedCrewsForSide(crews, cypher, qualificationOrder) {
  const base = sortByCypher(crews, cypher)
  const byId = new Map(base.map(crew => [String(crew.id), crew]))
  const ordered = []
  const savedIds = Array.isArray(qualificationOrder?.[cypher]) ? qualificationOrder[cypher] : []

  savedIds.forEach(id => {
    const key = String(id)
    const crew = byId.get(key)
    if (crew) {
      ordered.push(crew)
      byId.delete(key)
    }
  })

  return [...ordered, ...base.filter(crew => byId.has(String(crew.id)))]
}

function normalizeQualificationOrder(crews, qualificationOrder) {
  return ['A', 'B'].reduce((result, cypher) => {
    result[cypher] = orderedCrewsForSide(crews, cypher, qualificationOrder).map(crew => crew.id)
    return result
  }, { A: [], B: [] })
}

function pairKey(pair) {
  return pair.map(crew => String(crew.id)).join('|')
}

export default function QualificationTab({ battle, judges, djs, speakers, crews, refreshCrews }) {
  const [assignments, setAssignments] = useState({})
  const [showAssign,  setShowAssign]  = useState(false)
  const [idxA,        setIdxA]        = useState(0)
  const [idxB,        setIdxB]        = useState(0)
  const [qualificationOrder, setQualificationOrder] = useState({ A: [], B: [] })
  const [showQrLarge, setShowQrLarge] = useState(null)
  const channelRef = useRef(null)

  const cA = crews.filter(c => c.cypher === 'A').length
  const cB = crews.filter(c => c.cypher === 'B').length
  const diff = Math.abs(cA - cB)
  const weaker = cA < cB ? 'A' : 'B'

  const pairsA = useMemo(() => makePairs(orderedCrewsForSide(crews, 'A', qualificationOrder)), [crews, qualificationOrder])
  const pairsB = useMemo(() => makePairs(orderedCrewsForSide(crews, 'B', qualificationOrder)), [crews, qualificationOrder])
  const speakerAUrl = `${publicAppBaseUrl()}/speaker/A/${battle.id}`
  const speakerBUrl = `${publicAppBaseUrl()}/speaker/B/${battle.id}`
  // Keep the QR payload high-contrast for older and Honor/Android scanners.
  const speakerQrUrl = (url) => `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(String(url).trim())}&size=300x300&margin=8&qzone=4&ecc=M&color=000000&bgcolor=FFFFFF&charset-source=UTF-8`

  useEffect(() => { loadAssignments() }, [battle.id])

  useEffect(() => {
    let active = true
    const loadQualificationState = async () => {
      const { data, error } = await supabase
        .from('battles')
        .select('qualification_order, display_payload')
        .eq('id', battle.id)
        .single()

      if (!active || error) return

      const normalizedOrder = normalizeQualificationOrder(crews, data?.qualification_order)
      const savedIdxA = Number(data?.display_payload?.idxA)
      const savedIdxB = Number(data?.display_payload?.idxB)
      setQualificationOrder(normalizedOrder)
      setIdxA(Number.isFinite(savedIdxA) ? Math.max(0, Math.min(makePairs(orderedCrewsForSide(crews, 'A', normalizedOrder)).length, savedIdxA)) : 0)
      setIdxB(Number.isFinite(savedIdxB) ? Math.max(0, Math.min(makePairs(orderedCrewsForSide(crews, 'B', normalizedOrder)).length, savedIdxB)) : 0)
    }

    void loadQualificationState()
    return () => { active = false }
  }, [battle.id, crews.length])

  useEffect(() => {
    channelRef.current = new BroadcastChannel('citc_qualif_' + battle.id)
    channelRef.current.onmessage = event => {
      if (event.data?.requestRefresh) refreshCrews?.()
    }
    return () => channelRef.current?.close()
  }, [battle.id, refreshCrews])

  useEffect(() => {
    channelRef.current?.postMessage({
      idxA,
      idxB,
      qualificationOrder,
      crewsA: orderedCrewsForSide(crews, 'A', qualificationOrder),
      crewsB: orderedCrewsForSide(crews, 'B', qualificationOrder),
    })
  }, [crews, idxA, idxB, qualificationOrder])

  const loadAssignments = async () => {
    const { data } = await supabase.from('judges').select('id, cypher').eq('battle_id', battle.id)
    if (data) {
      const map = {}
      data.forEach(j => { if (j.cypher) map[j.id] = j.cypher })
      setAssignments(map)
    }
  }

  const assignJudge = async (judgeId, val) => {
    setAssignments(prev => ({ ...prev, [judgeId]: val }))
    await supabase.from('judges').update({ cypher: val }).eq('id', judgeId)
  }

  const syncPublicCircles = async (nextIdxA, nextIdxB, nextOrder = qualificationOrder) => {
    const { error } = await supabase.from('battles').update({
      qualification_order: normalizeQualificationOrder(crews, nextOrder),
      display_payload: { idxA: nextIdxA, idxB: nextIdxB },
      display_updated_at: new Date().toISOString(),
    }).eq('id', battle.id)
    if (error) console.error('Impossible de synchroniser l’affichage public des cercles', error)
  }

  const navigate = (side, delta) => {
    const nextIdxA = side === 'A'
      ? Math.max(0, Math.min(pairsA.length, idxA + delta))
      : idxA
    const nextIdxB = side === 'B'
      ? Math.max(0, Math.min(pairsB.length, idxB + delta))
      : idxB

    setIdxA(nextIdxA)
    setIdxB(nextIdxB)
    channelRef.current?.postMessage({ idxA: nextIdxA, idxB: nextIdxB })
    void syncPublicCircles(nextIdxA, nextIdxB, qualificationOrder)
  }

  const moveQualificationBattle = async (side, battleIndex, action) => {
    const pairs = side === 'A' ? pairsA : pairsB
    const currentIndex = side === 'A' ? idxA : idxB
    if (!pairs[battleIndex] || pairs.length < 2) return

    if (action === 'up' && battleIndex === 0) return
    if (action === 'down' && battleIndex >= pairs.length - 1) return
    if (action === 'end' && battleIndex >= pairs.length - 1) return
    if (action === 'afterCurrent' && battleIndex === currentIndex) return

    const currentKey = pairs[currentIndex] ? pairKey(pairs[currentIndex]) : null
    const nextPairs = pairs.map(pair => [...pair])
    const [moving] = nextPairs.splice(battleIndex, 1)
    let insertAt = nextPairs.length

    if (action === 'up') insertAt = Math.max(0, battleIndex - 1)
    if (action === 'down') insertAt = Math.min(nextPairs.length, battleIndex + 1)
    if (action === 'afterCurrent') {
      const remainingCurrentIndex = nextPairs.findIndex(pair => pairKey(pair) === currentKey)
      if (remainingCurrentIndex < 0) return
      insertAt = remainingCurrentIndex + 1
    }

    nextPairs.splice(insertAt, 0, moving)
    const nextOrder = { ...qualificationOrder, [side]: nextPairs.flat().map(crew => crew.id) }
    // Si le battle actuellement affiché descend d'une position, le battle
    // qui le suivait doit prendre immédiatement sa place à l'écran. L'index
    // reste donc identique, tandis que le battle déplacé se retrouve juste
    // après lui. Même logique pour "Mettre à la fin".
    const movedCurrentDown = action === 'down' && battleIndex === currentIndex
    const movedCurrentToEnd = action === 'end' && battleIndex === currentIndex
    // Si le battle juste après le battle actuel monte, il prend sa place.
    // L'index courant reste donc identique, mais il pointe maintenant vers
    // le battle déplacé.
    const movedNextIntoCurrent = action === 'up' && battleIndex === currentIndex + 1
    const nextIndex = movedCurrentDown || movedCurrentToEnd || movedNextIntoCurrent
      ? Math.min(currentIndex, nextPairs.length - 1)
      : Math.max(0, nextPairs.findIndex(pair => pairKey(pair) === currentKey))

    setQualificationOrder(nextOrder)
    if (side === 'A') setIdxA(nextIndex)
    else setIdxB(nextIndex)

    const nextIdxA = side === 'A' ? nextIndex : idxA
    const nextIdxB = side === 'B' ? nextIndex : idxB
    channelRef.current?.postMessage({ idxA: nextIdxA, idxB: nextIdxB, qualificationOrder: nextOrder })
    await syncPublicCircles(nextIdxA, nextIdxB, nextOrder)
  }

  const renderOrderActions = (side, battleIndex, pairs) => {
    const currentIndex = side === 'A' ? idxA : idxB
    const actionStyle = { padding: '3px 6px', fontSize: 10, lineHeight: 1.1 }
    const run = (action) => () => { void moveQualificationBattle(side, battleIndex, action) }
    return (
      <div className="flex" style={{ gap: 4, flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
        <button className="btn btn-ghost btn-sm" style={actionStyle} disabled={battleIndex === 0} onClick={run('up')}>↑ Monter</button>
        <button className="btn btn-ghost btn-sm" style={actionStyle} disabled={battleIndex >= pairs.length - 1} onClick={run('down')}>↓ Descendre</button>
        <button className="btn btn-ghost btn-sm" style={actionStyle} disabled={battleIndex === currentIndex || pairs.length < 2} onClick={run('afterCurrent')}>Après actuelle</button>
        <button className="btn btn-ghost btn-sm" style={actionStyle} disabled={battleIndex >= pairs.length - 1} onClick={run('end')}>Mettre à la fin</button>
      </div>
    )
  }

  const printSheets = (cypher) => {
    const filtered = orderedCrewsForSide(crews, cypher, qualificationOrder)
    const battles = makePairs(filtered)
    const assignedJudges = judges.filter(j => assignments[j.id] === cypher)
    const judgeNames = assignedJudges.length > 0 ? assignedJudges.map(j => j.name).join(', ') : '—'
    const accent = cypher === 'A' ? '#555' : '#c0392b'
    const safe = (value) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')

    const teamPanel = (crew) => `<div class="team-panel">
      <div class="team-id" style="color:${accent}">${safe(crew.sticker)}</div>
      <div class="team-body">
        <div class="crew-value">${safe(crew.name)}</div>
        <div class="score-stack">
          <div class="score-label">Danseur·euses 1</div>
          <div class="score-box">&nbsp;</div>
          <div class="score-label">Danseur·euses 2</div>
          <div class="score-box">&nbsp;</div>
        </div>
      </div>
    </div>`

    const battleCards = battles.map((battleTeams, index) => {
      const names = battleTeams.map(t => safe(t.sticker)).join(' <span class="versus">VS</span> ')
      const versusLayout = battleTeams.map((team, teamIndex) =>
        `${teamIndex > 0 ? '<div class="vs-divider">VS</div>' : ''}${teamPanel(team)}`
      ).join('')
      return `<section class="battle-card">
        <div class="battle-heading"><strong>Battle ${index + 1}</strong><span>${names}</span></div>
        <div class="battle-versus">${versusLayout}</div>
      </section>`
    }).join('')

    const w = window.open('', '_blank')
    if (!w) { alert('Autorisez les popups pour ouvrir la feuille des juges'); return }
    w.document.write(`<!DOCTYPE html><html lang="fr"><head>
      <meta charset="UTF-8">
      <title>${safe(battle.name)} — Feuille juges Cercle ${cypher}</title>
      <style>
        *{box-sizing:border-box}
        body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;padding:0;background:#fff}
        h1{font-size:18px;margin:0 0 3px;text-transform:uppercase;letter-spacing:.2px}
        .meta{font-size:10px;color:#555;margin:0 0 4px}
        .instruction{font-size:9px;color:#555;margin:0 0 7px;padding-bottom:5px;border-bottom:2px solid ${accent}}
        .battle-grid{display:flex;flex-direction:column;gap:5px}
        .battle-card{page-break-inside:avoid;break-inside:avoid;border:1px solid #aaa;margin:0;min-width:0}
        .battle-heading{display:flex;justify-content:space-between;align-items:center;gap:5px;background:#f1f1f1;border-bottom:1px solid #aaa;padding:3px 5px;font-size:8px;text-transform:uppercase}
        .battle-heading strong{font-size:9px;white-space:nowrap}
        .versus{font-weight:800;color:#888;margin:0 2px}
        .battle-versus{display:flex;width:100%;align-items:stretch}
        .team-panel{flex:1;min-width:0}
        .team-id{height:24px;display:flex;align-items:center;justify-content:center;border-bottom:1px solid #777;font-size:12px;font-weight:900}
        .team-body{display:grid;grid-template-columns:46% 54%;height:86px;min-height:0}
        .crew-value{display:flex;align-items:flex-start;padding:6px 5px;border-right:1px solid #777;font-size:10px;font-weight:900;text-transform:uppercase;line-height:1.1;overflow-wrap:anywhere}
        .score-stack{display:grid;grid-template-rows:16px 1fr 16px 1fr;height:100%}
        .score-label{display:flex;align-items:center;justify-content:center;border-bottom:1px solid #777;background:#fafafa;font-size:8px;font-weight:800;text-transform:uppercase;line-height:1}
        .score-box{min-height:0;border-bottom:1px solid #777}
        .score-box:last-child{border-bottom:0}
        .vs-divider{flex:0 0 42px;display:flex;align-items:center;justify-content:center;border-left:1px solid #777;border-right:1px solid #777;font-size:17px;font-weight:900;color:#333}
        .empty{padding:20px;text-align:center;color:#666;border:1px dashed #aaa;font-size:10px}
        @page{size:A4 portrait;margin:8mm}
        @media print{body{padding:0}.battle-grid{display:flex;flex-direction:column;gap:4px}.battle-card{page-break-inside:avoid;break-inside:avoid}}
        @media screen{body{max-width:800px;margin:0 auto;padding:18px;background:#fafafa}.battle-grid{gap:8px}.battle-card{background:#fff}}
      </style>
    </head><body>
      <h1>${safe(battle.name)} — Cercle ${cypher}</h1>
      <p class="meta">Juges : <strong>${safe(judgeNames)}</strong> &nbsp;|&nbsp; ${new Date().toLocaleDateString('fr-FR')} &nbsp;|&nbsp; ${filtered.length} équipe(s)</p>
      <p class="instruction">Noter les danseur·euses de chaque équipe séparément sur 5.</p>
      ${battleCards ? `<div class="battle-grid">${battleCards}</div>` : '<div class="empty">Aucune équipe inscrite dans le Cercle ' + cypher + '.</div>'}
    </body></html>`)
    w.document.close()
    setTimeout(() => w.print(), 250)
  }

  const printSpeakerSheets = () => {
    const safe = (value) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')

    const renderCircle = (cypher) => {
      const filtered = orderedCrewsForSide(crews, cypher, qualificationOrder)
      const isB = cypher === 'B'
      const rows = filtered.map((crew, index) => `<tr>
        <td class="sticker ${isB ? 'sticker-b' : 'sticker-a'}">${safe(crew.sticker)}</td>
        <td class="crew">${safe(crew.name)}</td>
        <td>${safe(crew.member1 || '—')}</td>
        <td>${safe(crew.member2 || '—')}</td>
      </tr>`).join('')

      return `<section class="circle-page ${isB ? 'circle-b' : 'circle-a'}">
        <div class="page-head">
          <div>
            <h1>${safe(battle.name)}</h1>
            <div class="subtitle">Feuille speaker — qualifications</div>
          </div>
          <div class="date">${new Date().toLocaleDateString('fr-FR')}</div>
        </div>
        <div class="circle-title">CERCLE ${cypher}</div>
        <div class="count">${filtered.length} équipe(s)</div>
        ${filtered.length ? `<table>
          <thead><tr><th>Sticker</th><th>Équipe</th><th>Danseur·euse 1</th><th>Danseur·euse 2</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>` : '<div class="empty">Aucune équipe inscrite dans ce cercle.</div>'}
      </section>`
    }

    const w = window.open('', '_blank')
    if (!w) { alert('Autorisez les popups pour ouvrir la feuille speaker'); return }
    w.document.write(`<!DOCTYPE html><html lang="fr"><head>
      <meta charset="UTF-8">
      <title>${safe(battle.name)} — Feuille speaker</title>
      <style>
        *{box-sizing:border-box}
        body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;background:#fff}
        .circle-page{min-height:277mm;page-break-after:always}
        .circle-page:last-child{page-break-after:auto}
        .page-head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:5px;margin-bottom:10px}
        h1{font-size:19px;margin:0;text-transform:uppercase;letter-spacing:.3px}
        .subtitle{font-size:10px;color:#666;margin-top:3px;text-transform:uppercase;letter-spacing:1px}
        .date{font-size:10px;color:#666}
        .circle-title{display:inline-block;color:#fff;background:#111;padding:6px 14px;font-size:16px;font-weight:900;letter-spacing:2px;margin-bottom:3px}
        .count{font-size:10px;color:#666;margin-bottom:8px}
        table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}
        th,td{border:1px solid #aaa;padding:6px 5px;vertical-align:middle;text-align:left;overflow-wrap:anywhere}
        th{background:#111;color:#fff;font-size:9px;text-transform:uppercase;letter-spacing:.4px}
        tbody tr:nth-child(even){background:#f3f3f3}
        .sticker{width:18%;text-align:center;font-weight:900}
        .sticker-a{color:#111}.sticker-b{color:#c00}
        .crew{width:32%;font-weight:900;text-transform:uppercase}
        .circle-b .page-head{border-bottom-color:#c00}
        .circle-b .circle-title,.circle-b th{background:#c00}
        .empty{border:1px dashed #aaa;padding:18px;text-align:center;color:#666;font-size:11px}
        @page{size:A4 portrait;margin:10mm}
        @media print{body{padding:0}.circle-page{min-height:277mm}}
        @media screen{body{max-width:800px;margin:0 auto;padding:18px;background:#fafafa}.circle-page{background:#fff;margin-bottom:18px;padding:18px;box-shadow:0 1px 8px rgba(0,0,0,.12)}}
      </style>
    </head><body>${renderCircle('A')}${renderCircle('B')}</body></html>`)
    w.document.close()
    setTimeout(() => w.print(), 250)
  }

  const openDisplayMode = async () => {
    const url = `${publicAppBaseUrl()}/live/${battle.id}`
    const { error } = await supabase.from('battles').update({
      qualification_order: normalizeQualificationOrder(crews, qualificationOrder),
      display_mode: 'circles',
      display_payload: { idxA, idxB },
      display_updated_at: new Date().toISOString(),
    }).eq('id', battle.id)
    if (error) {
      alert('Impossible d’ouvrir l’affichage public : ' + error.message)
      return
    }
    try { await navigator.clipboard?.writeText(url) } catch {}
    alert('Affichage public mis à jour')
  }

  return (
    <div>
      {showQrLarge && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`QR code speaker Cercle ${showQrLarge.side} agrandi`}
          onClick={() => setShowQrLarge(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,.88)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, cursor: 'zoom-out' }}
        >
          <div onClick={e => e.stopPropagation()} style={{ position: 'relative', background: '#111', border: `1px solid ${showQrLarge.side === 'B' ? '#3d0000' : 'var(--border2)'}`, borderRadius: 12, padding: 18, textAlign: 'center', cursor: 'default' }}>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setShowQrLarge(null)}
              style={{ position: 'absolute', top: 8, right: 8, zIndex: 1 }}
              aria-label="Fermer le QR code agrandi"
            >✕</button>
            <img src={showQrLarge.qrUrl} alt={`QR code speaker Cercle ${showQrLarge.side} agrandi`} style={{ display: 'block', width: 'min(78vw, 560px)', height: 'min(78vw, 560px)', maxWidth: 'calc(100vw - 80px)', maxHeight: 'calc(100vh - 130px)', background: '#fff', padding: 12, borderRadius: 6 }} />
            <div style={{ marginTop: 12, fontSize: 12, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: showQrLarge.side === 'B' ? 'var(--red)' : 'var(--text2)' }}>Speaker Cercle {showQrLarge.side}</div>
          </div>
        </div>
      )}

      {/* ══════ STATS ══════ */}
      <div className="grid2" style={{ marginBottom: 12 }}>
        <div className="card" style={{ textAlign: 'center', padding: '24px 16px' }}>
          <div className="label" style={{ marginBottom: 8 }}>Cercle A</div>
          <div style={{ fontSize: 56, fontWeight: 900, lineHeight: 1 }}>{cA}</div>
          <div className="muted" style={{ marginTop: 6 }}>équipes</div>
        </div>
        <div className="card" style={{ border: '1px solid #3d0000', textAlign: 'center', padding: '24px 16px' }}>
          <div className="label" style={{ marginBottom: 8 }}>Cercle B</div>
          <div style={{ fontSize: 56, fontWeight: 900, color: 'var(--red)', lineHeight: 1 }}>{cB}</div>
          <div className="muted" style={{ marginTop: 6 }}>équipes</div>
        </div>
      </div>

      <div className="card" style={{ textAlign: 'center', padding: '20px 16px', marginBottom: 12 }}>
        <div className="label" style={{ marginBottom: 8 }}>Total inscrit</div>
        <div style={{ fontSize: 48, fontWeight: 900, lineHeight: 1 }}>{crews.length}</div>
      </div>

      {crews.length > 0 && diff > 3 && (
        <div className="alert-warn" style={{ marginBottom: 12 }}>⚠️ <strong>Déséquilibre !</strong> Différence de {diff} équipes — orientez vers le Cercle {weaker}.</div>
      )}
      {crews.length > 0 && diff <= 3 && (
        <div className="alert-ok" style={{ marginBottom: 12 }}>✓ Cercles équilibrés — différence de {diff} équipe(s).</div>
      )}

      <div className="grid3" style={{ marginBottom: 24 }}>
        <div className="card card-sm">
          <div className="label" style={{ marginBottom: 8 }}>Juges ({judges.length})</div>
          {judges.length === 0 && <div className="caption">Aucun juge</div>}
          {judges.map(j => (
            <div key={j.id} className="flex-between" style={{ padding: '5px 0', borderBottom: '1px solid var(--border)' }}>
              <span style={{ fontSize: 13 }}>{j.name}</span>
              {assignments[j.id] && <span className={assignments[j.id] === 'A' ? 'badge-a' : 'badge-b'}>Cercle {assignments[j.id]}</span>}
            </div>
          ))}
        </div>
        <div className="card card-sm">
          <div className="label" style={{ marginBottom: 8 }}>DJs ({(djs||[]).length})</div>
          {(djs||[]).length === 0 && <div className="caption">Aucun DJ</div>}
          {(djs||[]).map(d => (
            <div key={d.id} style={{ padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>{d.name}</div>
          ))}
        </div>
        <div className="card card-sm">
          <div className="label" style={{ marginBottom: 8 }}>Speakers ({(speakers||[]).length})</div>
          {(speakers||[]).length === 0 && <div className="caption">Aucun speaker</div>}
          {(speakers||[]).map(s => (
            <div key={s.id} style={{ padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>{s.name}</div>
          ))}
        </div>
      </div>

      {/* ══════ SÉPARATEUR ══════ */}
      <div style={{ borderTop: '1px solid var(--border2)', marginBottom: 20 }} />

      {/* ══════ ACTIONS ══════ */}
      <div className="flex-between" style={{ marginBottom: 16 }}>
        <button
          className="btn"
          style={{
            background: showAssign ? 'var(--surface2)' : judges.some(j => assignments[j.id]) ? 'var(--green-dim)' : 'var(--white)',
            color:      showAssign ? 'var(--text2)'    : judges.some(j => assignments[j.id]) ? 'var(--green)'     : '#000',
            border:     `1px solid ${showAssign ? 'var(--border2)' : judges.some(j => assignments[j.id]) ? 'var(--green-dim)' : 'transparent'}`,
            fontWeight: 700, padding: '9px 18px',
          }}
          onClick={() => setShowAssign(v => !v)}
        >
          {showAssign
            ? '← Fermer'
            : judges.some(j => assignments[j.id])
              ? `✓ Juges assignés`
              : '⚙ Assigner les juges'
          }
        </button>
        <div className="flex" style={{ gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={() => refreshCrews?.()}>↻ Actualiser les équipes</button>
          <button className="btn btn-ghost btn-sm" onClick={openDisplayMode}>🖥 Affichage</button>
          <button className="btn btn-ghost btn-sm" onClick={printSpeakerSheets}>🖨 Impression speaker</button>
          <button className="btn btn-ghost btn-sm" onClick={() => printSheets('A')}>🖨 Imprimer Cercle A</button>
          <button className="btn btn-ghost btn-sm" onClick={() => printSheets('B')}>🖨 Imprimer Cercle B</button>
        </div>
      </div>

      {/* Panel assignation juges */}
      {showAssign && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="title-sm" style={{ marginBottom: 16 }}>Assigner les juges à un cercle</div>
          {judges.length === 0 && <div className="caption">Aucun juge configuré.</div>}
          {judges.map(j => (
            <div key={j.id} className="flex-between" style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
              <span style={{ fontWeight: 600 }}>{j.name}</span>
              <div className="flex" style={{ gap: 6 }}>
                {['A', 'B'].map(v => (
                  <button key={v} className="btn btn-sm" style={{
                    background: assignments[j.id] === v ? (v === 'A' ? 'var(--surface)' : 'var(--red-dim)') : 'transparent',
                    color: assignments[j.id] === v ? (v === 'A' ? 'var(--text)' : 'var(--red)') : 'var(--text3)',
                    border: `1px solid ${assignments[j.id] === v ? (v === 'A' ? 'var(--border)' : 'var(--red-dim)') : 'var(--border2)'}`,
                  }} onClick={() => assignJudge(j.id, v)}>Cercle {v}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ══════ GESTION BATTLES ══════ */}
      <div style={{ borderTop: '1px solid var(--border2)', paddingTop: 20 }}>
        <div className="grid2" style={{ gap: 12 }}>
          {[{ side: 'A', pairs: pairsA, idx: idxA }, { side: 'B', pairs: pairsB, idx: idxB }].map(({ side, pairs, idx }) => {
            const isB    = side === 'B'
            const cur    = pairs[idx]
            const isTrio = cur?.length === 3
            // Dans l'administration, afficher toutes les battles restantes
            // pour vérifier immédiatement si une actualisation est nécessaire.
            const upcoming = pairs.slice(idx + 1)

            return (
              <div key={side} className="card" style={{ border: isB ? '1px solid #3d0000' : '1px solid var(--border2)' }}>
                <div className="flex-between" style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 3, textTransform: 'uppercase', color: isB ? 'var(--red)' : 'var(--text2)' }}>
                    Cercle {side}{isTrio ? ' — BATTLE À 3' : ''}
                  </div>
                  <div className="muted" style={{ fontSize: 11 }}>
                    {pairs.length === 0 ? '—' : idx >= pairs.length ? 'Terminé' : `${idx + 1} / ${pairs.length}`}
                  </div>
                </div>

                {pairs.length === 0 ? (
                  <div className="caption" style={{ textAlign: 'center', padding: '20px 0' }}>Aucune équipe</div>
                ) : idx >= pairs.length ? (
                  <div style={{ textAlign: 'center', padding: '20px 0', color: isB ? 'var(--red)' : 'var(--text2)', fontWeight: 700, fontSize: 14 }}>
                    ✓ Fin du Cercle {side}
                  </div>
                ) : (
                  <>
                    <div style={{ textAlign: 'center', padding: '8px 0 12px' }}>
                      {cur.map((t, i) => (
                        <div key={t.id}>
                          {i > 0 && <div style={{ fontSize: 12, color: 'var(--text3)', fontWeight: 700, letterSpacing: 3, margin: '8px 0' }}>VS</div>}
                          <div style={{ fontSize: 11, fontWeight: 800, color: isB ? 'var(--red)' : 'var(--text2)', letterSpacing: 2, marginBottom: 2 }}>{t.sticker}</div>
                          <div style={{ fontSize: 20, fontWeight: 900, textTransform: 'uppercase', color: isB ? 'var(--red)' : 'var(--text)' }}>{t.name}</div>
                        </div>
                      ))}
                    </div>

                    {renderOrderActions(side, idx, pairs)}

                    <div className="flex-center" style={{ gap: 8, marginBottom: 14 }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={idx <= 0}
                        onClick={() => navigate(side, -1)}
                        style={{ opacity: idx <= 0 ? 0.3 : 1 }}
                      >← Précédent</button>
                      <button
                        className="btn btn-sm"
                        disabled={idx >= pairs.length}
                        onClick={() => navigate(side, 1)}
                        style={{
                          opacity: idx >= pairs.length ? 0.3 : 1,
                          background: isB ? 'var(--red-dim)' : 'var(--surface)',
                          color: isB ? 'var(--red)' : 'var(--text)',
                          border: `1px solid ${isB ? 'var(--red-dim)' : 'var(--border)'}`,
                        }}
                      >Suivant →</button>
                    </div>

                    {upcoming.length > 0 && (
                      <div style={{ borderTop: '1px solid var(--border2)', paddingTop: 10 }}>
                        <div style={{ fontSize: 9, fontWeight: 700, color: 'var(--text3)', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 6 }}>À suivre</div>
                        {upcoming.map((pair, i) => {
                          const pairIndex = idx + i + 1
                          return (
                          <div key={pairIndex} style={{ padding: '6px 0', borderBottom: '1px solid var(--border)', color: 'var(--text3)', textTransform: 'uppercase' }}>
                            <div style={{ fontSize: 11, fontWeight: 600 }}>
                              <span style={{ color: 'var(--text2)', marginRight: 6 }}>Battle {pairIndex + 1}</span>
                              {pair.map(t => `${t.sticker} ${t.name}`).join(' vs ')}
                            </div>
                            {renderOrderActions(side, pairIndex, pairs)}
                          </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 20, marginBottom: 24 }}>
        {[{ side: 'A', url: speakerAUrl }, { side: 'B', url: speakerBUrl }].map(({ side, url }) => {
          const isB = side === 'B'
          const qrUrl = speakerQrUrl(url)
          return (
            <div key={side} className="card" style={{ border: `1px solid ${isB ? '#3d0000' : 'var(--border2)'}`, display: 'flex', alignItems: 'center', gap: 16, padding: 14 }}>
              <img
                src={qrUrl}
                alt={`QR code speaker Cercle ${side}`}
                width="112"
                height="112"
                onClick={() => setShowQrLarge({ side, url, qrUrl })}
                title="Cliquer pour agrandir le QR code"
                style={{ display: 'block', background: '#fff', padding: 5, borderRadius: 5, flex: '0 0 auto', cursor: 'zoom-in' }}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: isB ? 'var(--red)' : 'var(--text2)', marginBottom: 6 }}>Speaker Cercle {side}</div>
                <div style={{ fontWeight: 800, marginBottom: 4 }}>Scanner pour afficher le Cercle {side}</div>
                <div className="muted" style={{ fontSize: 11, lineHeight: 1.35, overflowWrap: 'anywhere' }}>{url}</div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
