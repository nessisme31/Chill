import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import './PublicLivePage.css'

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function sortCircleCrews(crews, side) {
  return (crews || [])
    .filter(crew => crew.cypher === side)
    .sort((a, b) => (parseInt(a.sticker?.slice(1)) || 0) - (parseInt(b.sticker?.slice(1)) || 0))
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
  return [team.sticker, team.name].filter(Boolean).join(' ')
}

function roundLabel(size, round) {
  const finalRound = Math.log2(size)
  if (round === finalRound) return 'Finale'
  const entrants = size / (2 ** (round - 1))
  if (entrants === 4) return 'Demi-finale'
  if (entrants === 8) return 'Quarts'
  return `1/${entrants / 2} finale`
}

function buildBracket(size, slots) {
  const finalRound = Math.log2(size)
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
    bracket[slot.round][slot.match_number][key] = {
      id: slot.crew_id || `guest-${slot.id}`,
      name: slot.team_name,
      sticker: slot.sticker,
      isGuest: slot.is_guest,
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

function TeamCard({ team, winner, loser, fontSize }) {
  return (
    <div className={`live-team ${winner ? 'winner' : ''} ${loser ? 'loser' : ''}`} style={{ fontSize }}>
      {team ? teamName(team) : '?'}
    </div>
  )
}

function PublicBracket({ battle, slots }) {
  const size = Number(battle.top_size) === 32 ? 32 : 16
  const finalRound = Math.log2(size)
  const sideRounds = finalRound - 1
  const bracket = buildBracket(size, slots)
  const columns = []
  for (let round = 1; round <= sideRounds; round++) {
    const count = size / (2 ** round) / 2
    columns.push({ id: `left-${round}`, round, side: 'left', matches: Array.from({ length: count }, (_, i) => i + 1) })
  }
  columns.push({ id: 'final', round: finalRound, side: 'final', matches: [1] })
  for (let round = sideRounds; round >= 1; round--) {
    const count = size / (2 ** round) / 2
    const start = size / (2 ** round) / 2 + 1
    columns.push({ id: `right-${round}`, round, side: 'right', matches: Array.from({ length: count }, (_, i) => start + i) })
  }
  const names = Object.values(bracket).flatMap(round => Object.values(round)).flatMap(match => [match.team1, match.team2]).filter(Boolean).map(teamName)
  const longest = Math.max(1, ...names.map(name => name.length))
  const fontSize = clamp(22 - longest * .18, 10, 22)
  const finalMatch = bracket[finalRound]?.[1]
  const champion = finalMatch?.winner ? finalMatch[finalMatch.winner] : null
  const scale = useStageScale(1600, 900)

  return (
    <div className="live-viewport">
      <div className="live-bracket-stage" style={{ transform: `scale(${scale})`, backgroundImage: battle.display_payload?.background ? `url(\"${battle.display_payload.background}\")` : undefined }}>
      <div className="live-bracket-grid" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(110px, 1fr))` }}>
        {columns.map(column => (
          <div key={column.id} className={`live-round ${column.side === 'final' ? 'final' : ''}`}>
            <div className="live-round-label">{roundLabel(size, column.round)}</div>
            <div className="live-round-matches">
              {column.matches.map(matchNumber => {
                const match = bracket[column.round]?.[matchNumber] || {}
                return (
                  <div key={matchNumber} className="live-match">
                    <TeamCard team={match.team1} winner={match.winner === 'team1'} loser={Boolean(match.winner && match.winner !== 'team1')} fontSize={fontSize} />
                    <TeamCard team={match.team2} winner={match.winner === 'team2'} loser={Boolean(match.winner && match.winner !== 'team2')} fontSize={fontSize} />
                  </div>
                )
              })}
            </div>
            {column.side === 'final' && champion && (
              <div className="live-champion"><div>CHAMPION</div><strong>{teamName(champion)}</strong></div>
            )}
          </div>
        ))}
      </div>
      </div>
    </div>
  )
}

function CircleSide({ side, crews, index }) {
  const teams = sortCircleCrews(crews, side)
  const pairs = makeCirclePairs(teams)
  const current = pairs[index] || []
  const upcoming = pairs.slice(index + 1)
  const isA = side === 'A'
  return (
    <section className={`circle-side ${isA ? 'circle-a' : 'circle-b'}`}>
      <div className="circle-header">CERCLE {side}</div>
      <div className="circle-current">
        <div className="circle-current-title">MAINTENANT DANS LE CERCLE</div>
        <div className="circle-current-teams" style={{ gridTemplateColumns: `repeat(${Math.max(1, current.length)}, minmax(0, 1fr))` }}>
          {current.map(team => <div className="circle-current-team" key={team.id}>
            <small>{team.sticker}</small>
            <strong style={circleNameStyle(team.name, current.length > 1 ? .19 : .38, 40, 16)}>{team.name}</strong>
          </div>)}
        </div>
      </div>
      <div className="circle-follow-title">À SUIVRE</div>
      <div className="circle-follow-list">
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
      <div className="circle-count">{upcoming.reduce((total, pair) => total + pair.length, 0)} CREW EN SUIVANT</div>
    </section>
  )
}

function PublicCircles({ crews, payload }) {
  const scale = useStageScale(1920, 1080)
  return (
    <div className="live-viewport">
      <div className="live-circles-stage" style={{ transform: `scale(${scale})` }}>
        <div className="live-circles-page">
          <div className="circles-logo"><img src="/CITC-Stamp-White.png" alt="Chill in the City" /></div>
          <CircleSide side="A" crews={crews} index={Number(payload?.idxA) || 0} />
          <div className="circles-divider" />
          <CircleSide side="B" crews={crews} index={Number(payload?.idxB) || 0} />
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

  const load = async () => {
    const [{ data: battleData }, { data: crewData }, { data: slotData }] = await Promise.all([
      supabase.from('battles').select('*').eq('id', battleId).single(),
      supabase.from('crews').select('*').eq('battle_id', battleId).order('created_at'),
      supabase.from('bracket_slots').select('*').eq('battle_id', battleId).order('round').order('match_number').order('position'),
    ])
    setBattle(battleData || null)
    setCrews(crewData || [])
    setSlots(slotData || [])
    setLoading(false)
  }

  useEffect(() => {
    load()
    const channel = supabase.channel(`public-live-${battleId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'battles', filter: `id=eq.${battleId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crews', filter: `battle_id=eq.${battleId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bracket_slots', filter: `battle_id=eq.${battleId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [battleId])

  if (loading) return <div className="live-empty">Chargement…</div>
  if (!battle) return <div className="live-empty">Battle introuvable</div>
  if (battle.display_mode === 'bracket') return <PublicBracket battle={battle} slots={slots} />
  if (battle.display_mode === 'circles') return <PublicCircles crews={crews} payload={battle.display_payload || {}} />
  return <div className="live-empty" />
}
