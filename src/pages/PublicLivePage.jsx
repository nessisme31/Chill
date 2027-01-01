import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import './PublicLivePage.css'

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function sortCircleCrews(crews, side) {
  return (crews || [])
    .filter(crew => crew.cypher === side)
    .sort((a, b) => (parseInt(a.sticker?.slice(1)) || 0) - (parseInt(b.sticker?.slice(1)) || 0))
}

function orderCircleCrews(crews, side, qualificationOrder) {
  const base = sortCircleCrews(crews, side)
  const byId = new Map(base.map(crew => [String(crew.id), crew]))
  const ordered = []
  const savedIds = Array.isArray(qualificationOrder?.[side]) ? qualificationOrder[side] : []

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

function makeCirclePairs(crews) {
  if (!crews.length) return []
  const pairs = []
  if (crews.length % 2 === 0) {
    for (let i = 0; i < crews.length; i += 2) pairs.push([crews[i], crews[i + 1]])
  } else {
    for (let i = 0; i < crews.length - 3; i += 2) pairs.push([crews[i], crews[i + 1]])
    if (crews.length >= 3) pairs.push(crews.slice(-3))
    else pairs.push([crews[0]])
  }
  return pairs
}

function fitTextSize(value, maxSize, minSize, maxWidth) {
  if (typeof document === 'undefined') return maxSize
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return maxSize
  const text = String(value || '')
  context.font = `900 ${maxSize}px Arial Black, Arial, sans-serif`
  const measured = context.measureText(text).width
  if (!measured || measured <= maxWidth) return maxSize
  return Math.max(minSize, Math.floor(maxSize * maxWidth / measured))
}

function measureTextWidth(value, size) {
  if (typeof document === 'undefined') return 0
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return 0
  context.font = `900 ${size}px Arial Black, Arial, sans-serif`
  return context.measureText(String(value || '')).width
}

function fitBracketLabel(value, maxSize, maxWidth) {
  const oneLineSize = fitTextSize(value, maxSize, 8, maxWidth)
  if (measureTextWidth(value, oneLineSize) <= maxWidth + 1) {
    return { fontSize: oneLineSize, multiline: false }
  }
  return {
    fontSize: fitTextSize(value, maxSize, 8, maxWidth * 2),
    multiline: true,
  }
}

function circleNameStyle(name, maxWidthRatio, maxSize, minSize) {
  const viewportWidth = typeof window === 'undefined' ? 1920 : Math.max(window.innerWidth, 1280)
  const fontSize = fitTextSize(name, maxSize, minSize, viewportWidth * maxWidthRatio * 2)
  return {
    fontSize: `${fontSize}px`,
    lineHeight: 1.02,
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
    overflowWrap: 'anywhere',
    wordBreak: 'break-word',
  }
}

function teamName(team) {
  if (!team) return '?'
  return team.name || '?'
}

function roundLabel(size, round) {
  const finalRound = Math.log2(size)
  if (round === finalRound) return 'Finale'
  const entrants = size / (2 ** (round - 1))
  if (entrants === 4) return 'Demi-finale'
  if (entrants === 8) return 'Quarts'
  return `1/${entrants / 2} finale`
}

function bracketSeedPairs(size) {
  if (size === 32) return [
    [1, 32], [16, 17], [9, 24], [8, 25],
    [5, 28], [12, 21], [13, 20], [4, 29],
    [2, 31], [15, 18], [10, 23], [7, 26],
    [6, 27], [11, 22], [14, 19], [3, 30],
  ]
  return [
    [1, 16], [8, 9], [5, 12], [4, 13],
    [2, 15], [7, 10], [6, 11], [3, 14],
  ]
}

function buildBracket(size, slots) {
  const finalRound = Math.log2(size)
  const seedPairs = bracketSeedPairs(size)
  const bracket = {}
  for (let round = 1; round <= finalRound; round++) {
    bracket[round] = {}
    for (let match = 1; match <= size / (2 ** round); match++) {
      bracket[round][match] = { team1: null, team2: null, winner: null }
    }
  }
  for (const slot of slots || []) {
    if (!bracket[slot.round]?.[slot.match_number]) continue
    const key = slot.position === 1 ? 'team1' : 'team2'
    const seed = slot.round === 1 ? seedPairs[slot.match_number - 1]?.[slot.position - 1] : null
    bracket[slot.round][slot.match_number][key] = {
      id: slot.crew_id || `guest-${slot.id}`,
      name: slot.team_name,
      sticker: slot.sticker,
      isGuest: slot.is_guest,
      seed,
    }
    if (slot.is_winner) bracket[slot.round][slot.match_number].winner = key
  }
  for (let round = 1; round < finalRound; round++) {
    for (const [matchNumber, match] of Object.entries(bracket[round])) {
      if (!match.winner || !match[match.winner]) continue
      const nextMatch = Math.ceil(Number(matchNumber) / 2)
      const nextSlot = Number(matchNumber) % 2 === 1 ? 'team1' : 'team2'
      bracket[round + 1][nextMatch][nextSlot] = match[match.winner]
    }
  }
  return bracket
}

function useStageScale(width, height) {
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const resize = () => setScale(Math.min(window.innerWidth / width, window.innerHeight / height))
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [width, height])
  return scale
}

const PUBLIC_BRACKET_STYLE = `
  .live-viewport{width:100vw;height:100vh;overflow:hidden;background:#000;display:flex;align-items:center;justify-content:center}
  .live-bracket-stage{width:1600px;height:900px;padding:0;overflow:hidden;background:#000;background-size:cover;background-position:center;flex:0 0 auto;transform-origin:center center}
  .public-bracket-canvas{position:relative;width:1600px;height:900px;overflow:hidden;background:transparent}
  .public-bracket-match{position:absolute;width:184px;height:84px;display:flex;flex-direction:column;gap:4px}
  .public-bracket-team{width:184px;height:40px;flex:0 0 40px;display:flex;align-items:center;padding:0 14px;gap:7px;border-radius:8px;background:#fff;color:#090909;font-size:25px;font-weight:900;line-height:.95;letter-spacing:.01em;text-transform:uppercase;white-space:normal;overflow:hidden;direction:ltr}
  .public-bracket-final .public-bracket-team{flex:0 0 184px}
  .public-bracket-team.align-left{justify-content:flex-start;text-align:left}
  .public-bracket-team.align-right{justify-content:flex-end;text-align:right}
  .public-bracket-label{display:block;min-width:0;max-width:100%;overflow:visible;text-overflow:clip;white-space:nowrap;line-height:.95}
  .public-bracket-label.multiline{white-space:normal;overflow-wrap:anywhere;word-break:break-word;text-overflow:clip;line-height:.9;text-align:inherit}
  .public-bracket-rank{flex:0 0 28px;font-size:13px;line-height:1;font-weight:900;color:#777;white-space:nowrap}
  .public-bracket-team.winner{opacity:1}
  .public-bracket-team.loser{opacity:.3}
  .public-bracket-final{position:absolute;left:596px;width:413px;height:40px;display:flex;gap:45px}
  .public-bracket-champion{position:absolute;top:500px;left:50%;width:360px;transform:translateX(-50%);padding:10px 14px;border:2px solid #f1c84b;border-radius:8px;background:#c79617;color:#1a1200;box-shadow:0 0 22px rgba(212,160,23,.45);text-align:center;text-transform:uppercase}
  .public-bracket-champion div{margin-bottom:5px;font-size:13px;font-weight:900;letter-spacing:.08em}
  .public-bracket-champion strong{display:block;font-size:22px;font-weight:900;overflow-wrap:anywhere;word-break:break-word;white-space:normal}
`

function TeamCard({ team, winner, loser, side = 'left', fontSize }) {
  const label = team ? teamName(team) : '?'
  // Keep a small safety margin inside the 184px card. Short names keep the
  // global size, while only names that need it are reduced individually.
  const rank = team?.seed ? `#${team.seed}` : ''
  const fitted = fitBracketLabel(label, Number(fontSize) || 25, rank ? 108 : 136)
  return (
    <div className={`public-bracket-team ${side === 'right' ? 'align-right' : 'align-left'} ${winner ? 'winner' : ''} ${loser ? 'loser' : ''}`}>
      {rank && <span className="public-bracket-rank">{rank}</span>}
      <span className={`public-bracket-label ${fitted.multiline ? 'multiline' : ''}`} style={{ fontSize: `${fitted.fontSize}px` }}>{label}</span>
    </div>
  )
}

function PublicBracket({ battle, slots }) {
  const size = Number(battle.top_size) === 32 ? 32 : 16
  const finalRound = Math.log2(size)
  const sideRounds = finalRound - 1
  const bracket = buildBracket(size, slots)
  const names = Object.values(bracket).flatMap(round => Object.values(round)).flatMap(match => [match.team1, match.team2]).filter(Boolean).map(teamName)
  const longest = Math.max(1, ...names.map(name => name.length))
  const fontSize = clamp(25 - longest * .22, 13, 25)
  const finalMatch = bracket[finalRound]?.[1]
  const champion = finalMatch?.winner ? finalMatch[finalMatch.winner] : null
  const scale = useStageScale(1600, 900)

  const teamHeight = 40
  const teamGap = 4
  const matchHeight = teamHeight * 2 + teamGap
  const matchGap = 18
  const firstRoundCount = size / 4
  const firstRoundTotal = firstRoundCount * matchHeight + Math.max(0, firstRoundCount - 1) * matchGap
  const firstRoundTop = (900 - firstRoundTotal) / 2
  const positionsByRound = { 1: [] }

  for (let i = 0; i < firstRoundCount; i++) {
    positionsByRound[1].push(firstRoundTop + i * (matchHeight + matchGap))
  }
  if (sideRounds >= 2) {
    positionsByRound[2] = positionsByRound[1].map(top => top + (matchHeight - teamHeight) / 2)
  }
  for (let round = 3; round <= sideRounds; round++) {
    const previous = positionsByRound[round - 1]
    positionsByRound[round] = []
    for (let i = 0; i < previous.length; i += 2) {
      positionsByRound[round].push((previous[i] + previous[i + 1]) / 2)
    }
  }

  const teamWidth = 184
  const leftX = sideRounds === 4 ? [44, 242, 378, 470] : [150, 330, 462]
  const rightX = sideRounds === 4
    ? [1379, 1179, 1044, 953]
    : leftX.map(x => 1600 - teamWidth - x)
  const finalTop = 900 / 2 - teamHeight / 2

  const renderSideRound = (side, round, roundIndex) => {
    const totalMatches = size / (2 ** round)
    const sideMatchCount = totalMatches / 2
    const startMatch = side === 'left' ? 1 : sideMatchCount + 1
    const x = side === 'left' ? leftX[roundIndex] : rightX[roundIndex]

    if (round === 1) {
      return Array.from({ length: sideMatchCount }, (_, index) => {
        const matchNumber = startMatch + index
        const match = bracket[round]?.[matchNumber] || {}
        return (
          <div key={`${side}-${round}-${matchNumber}`} className="public-bracket-match" style={{ left: x, top: positionsByRound[round][index] }}>
            <TeamCard team={match.team1} winner={match.winner === 'team1'} loser={Boolean(match.winner && match.winner !== 'team1')} side={side} fontSize={fontSize} />
            <TeamCard team={match.team2} winner={match.winner === 'team2'} loser={Boolean(match.winner && match.winner !== 'team2')} side={side} fontSize={fontSize} />
          </div>
        )
      })
    }

    // From round two onward, show one slot per previous-round match.
    // This is the compact layout used in the reference image.
    return Array.from({ length: totalMatches }, (_, slotIndex) => {
      const matchNumber = startMatch + Math.floor(slotIndex / 2)
      const slotKey = slotIndex % 2 === 0 ? 'team1' : 'team2'
      const match = bracket[round]?.[matchNumber] || {}
      const team = match[slotKey]
      return (
        <div key={`${side}-${round}-${matchNumber}-${slotKey}`} className="public-bracket-match public-bracket-single" style={{ left: x, top: positionsByRound[round][slotIndex] }}>
          <TeamCard team={team} winner={match.winner === slotKey} loser={Boolean(match.winner && match.winner !== slotKey)} side={side} fontSize={fontSize} />
        </div>
      )
    })
  }

  return (
    <div className="live-viewport">
      <style>{PUBLIC_BRACKET_STYLE}</style>
      <div className="live-bracket-stage" style={{ transform: `scale(${scale})`, backgroundImage: battle.display_payload?.background ? `url(\"${battle.display_payload.background}\")` : undefined }}>
        <div className={`public-bracket-canvas top-${size}`}>
          {Array.from({ length: sideRounds }, (_, roundIndex) => renderSideRound('left', roundIndex + 1, roundIndex))}
          {Array.from({ length: sideRounds }, (_, roundIndex) => renderSideRound('right', roundIndex + 1, roundIndex))}

          <div className="public-bracket-final" style={{ top: finalTop }}>
            <TeamCard team={finalMatch?.team1} winner={finalMatch?.winner === 'team1'} loser={Boolean(finalMatch?.winner && finalMatch.winner !== 'team1')} side="left" fontSize={fontSize} />
            <TeamCard team={finalMatch?.team2} winner={finalMatch?.winner === 'team2'} loser={Boolean(finalMatch?.winner && finalMatch.winner !== 'team2')} side="right" fontSize={fontSize} />
          </div>

          {champion && (
            <div className="public-bracket-champion">
              <div>CHAMPION</div>
              <strong>{teamName(champion)}</strong>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CircleSide({ side, crews, index, qualificationOrder }) {
  const teams = orderCircleCrews(crews, side, qualificationOrder)
  const pairs = makeCirclePairs(teams)
  const current = pairs[index] || []
  const upcoming = pairs.slice(index + 1)
  const isA = side === 'A'
  const followListRef = useRef(null)
  const [hiddenUpcomingCount, setHiddenUpcomingCount] = useState(0)

  useLayoutEffect(() => {
    const measureHiddenRows = () => {
      const list = followListRef.current
      if (!list) return
      const rows = Array.from(list.children)
      const listRect = list.getBoundingClientRect()
      let visibleRows = 0
      for (const row of rows) {
        const rowRect = row.getBoundingClientRect()
        if (rowRect.bottom <= listRect.bottom + 1) visibleRows += 1
        else break
      }
      const hiddenCount = upcoming.slice(visibleRows).reduce((total, pair) => total + pair.length, 0)
      setHiddenUpcomingCount(hiddenCount)
    }

    measureHiddenRows()
    const observer = typeof ResizeObserver !== 'undefined' && followListRef.current
      ? new ResizeObserver(measureHiddenRows)
      : null
    if (observer) observer.observe(followListRef.current)
    window.addEventListener('resize', measureHiddenRows)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measureHiddenRows)
    }
  }, [upcoming.length, index])

  return (
    <section className={`circle-side ${isA ? 'circle-a' : 'circle-b'}`}>
      <div className="circle-header">CERCLE {side}</div>
      <div className="circle-current">
        <div className="circle-current-title">MAINTENANT DANS LE CERCLE</div>
        <div className="circle-current-teams" style={{ gridTemplateColumns: `repeat(${Math.max(1, current.length)}, minmax(0, 1fr))` }}>
          {current.map(team => <div className="circle-current-team" key={team.id}>
            <small>{team.sticker}</small>
            <strong style={{ ...circleNameStyle(team.name, current.length > 1 ? .19 : .38, 40, 16), fontWeight: 900 }}>{team.name}</strong>
          </div>)}
        </div>
      </div>
      <div className="circle-follow-title">À SUIVRE</div>
      <div className="circle-follow-list" ref={followListRef}>
        {upcoming.map((pair, indexPair) => (
          <div className="circle-follow" key={indexPair} style={{ gridTemplateColumns: `repeat(${Math.max(1, pair.length * 2 - 1)}, minmax(0, 1fr))` }}>
            {pair.map((team, index) => (
              <span key={team.id} className="circle-follow-team">
                <small>{team.sticker}</small>
                <strong style={circleNameStyle(team.name, pair.length === 3 ? .12 : .17, 20, 10)}>{team.name}</strong>
              </span>
            )).flatMap((node, index, array) => index < array.length - 1 ? [node, <b key={`vs-${index}`}>VS</b>] : [node])}
          </div>
        ))}
      </div>
      {hiddenUpcomingCount > 0 && <div className="circle-count">{hiddenUpcomingCount} CREW EN SUIVANT</div>}
    </section>
  )
}

function PublicCircles({ crews, payload, qualificationOrder }) {
  const scale = useStageScale(1920, 1080)
  return (
    <div className="live-viewport">
      <div className="live-circles-stage" style={{ transform: `scale(${scale})` }}>
        <div className="live-circles-page">
          <div className="circles-logo"><img src="/CITC-Stamp-White.png" alt="Chill in the City" /></div>
          <CircleSide side="A" crews={crews} index={Number(payload?.idxA) || 0} qualificationOrder={qualificationOrder} />
          <div className="circles-divider" />
          <CircleSide side="B" crews={crews} index={Number(payload?.idxB) || 0} qualificationOrder={qualificationOrder} />
        </div>
      </div>
    </div>
  )
}

export default function PublicLivePage({ battleId }) {
  const [battle, setBattle] = useState(null)
  const [crews, setCrews] = useState([])
  const [slots, setSlots] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    let channel = null
    let pollTimer = null
    let reconnectTimer = null
    let requestInFlight = false

    const load = async () => {
      if (!active || requestInFlight) return
      requestInFlight = true

      try {
        const results = await Promise.all([
          supabase.from('battles').select('*').eq('id', battleId).single(),
          supabase.from('crews').select('*').eq('battle_id', battleId).order('created_at'),
          supabase.from('bracket_slots').select('*').eq('battle_id', battleId).order('round').order('match_number').order('position'),
        ])
        if (!active) return

        const firstError = results.find(result => result.error)?.error
        if (firstError) throw firstError

        const [battleResult, crewsResult, slotsResult] = results
        // Ne remplacer l’affichage que lorsque les trois requêtes ont réussi.
        // En cas de panne réseau, le dernier snapshot correct reste visible.
        setBattle(battleResult.data || null)
        setCrews(crewsResult.data || [])
        setSlots(slotsResult.data || [])
      } catch (error) {
        if (!active) return
        console.warn('Synchronisation de la page OBS impossible', error)
      } finally {
        if (active) {
          setLoading(false)
          requestInFlight = false
        }
      }
    }

    const scheduleReconnect = () => {
      if (!active || reconnectTimer) return
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null
        subscribe()
        void load()
      }, 2500)
    }

    const subscribe = () => {
      if (!active) return
      if (channel) supabase.removeChannel(channel)
      channel = supabase.channel(`public-live-${battleId}-${Date.now()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'battles', filter: `id=eq.${battleId}` }, () => { void load() })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'crews', filter: `battle_id=eq.${battleId}` }, () => { void load() })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bracket_slots', filter: `battle_id=eq.${battleId}` }, () => { void load() })
        .subscribe(status => {
          if (!active) return
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            scheduleReconnect()
          }
        })
    }

    const handleOnline = () => {
      subscribe()
      void load()
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        subscribe()
        void load()
      }
    }

    void load()
    subscribe()
    pollTimer = window.setInterval(() => { void load() }, 5000)
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      active = false
      if (pollTimer) window.clearInterval(pollTimer)
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibility)
      if (channel) supabase.removeChannel(channel)
    }
  }, [battleId])

  if (loading && !battle) return <div className="live-empty">Chargement…</div>
  if (!battle) return <div className="live-empty">Battle introuvable ou connexion indisponible</div>
  if (battle.display_mode === 'bracket') return <PublicBracket battle={battle} slots={slots} />
  if (battle.display_mode === 'circles') return <PublicCircles crews={crews} payload={battle.display_payload || {}} qualificationOrder={battle.qualification_order || {}} />
  return <div className="live-empty" />
}
