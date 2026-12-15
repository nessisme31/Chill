import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import './SpeakerPage.css'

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

function makePairs(crews) {
  if (!crews.length) return []
  const pairs = []
  if (crews.length % 2 === 0) {
    for (let i = 0; i < crews.length; i += 2) pairs.push([crews[i], crews[i + 1]])
  } else {
    for (let i = 0; i < crews.length - 3; i += 2) pairs.push([crews[i], crews[i + 1]])
    pairs.push(crews.slice(-3))
  }
  return pairs
}

function SpeakerTeam({ crew, side, current = false }) {
  return (
    <div className={`speaker-team ${side === 'B' ? 'speaker-team-b' : 'speaker-team-a'} ${current ? 'speaker-team-current' : ''}`}>
      <small>{crew.sticker || ''}</small>
      <strong>{crew.name}</strong>
      {(crew.member1 || crew.member2) && (
        <span>{[crew.member1, crew.member2].filter(Boolean).join(' · ')}</span>
      )}
    </div>
  )
}

export default function SpeakerPage({ battleId, side }) {
  const [battle, setBattle] = useState(null)
  const [crews, setCrews] = useState([])
  const [loading, setLoading] = useState(true)
  const normalizedSide = String(side || 'A').toUpperCase() === 'B' ? 'B' : 'A'

  const load = async () => {
    const [{ data: battleData }, { data: crewData }] = await Promise.all([
      supabase.from('battles').select('*').eq('id', battleId).single(),
      supabase.from('crews').select('*').eq('battle_id', battleId).order('created_at'),
    ])
    setBattle(battleData || null)
    setCrews(crewData || [])
    setLoading(false)
  }

  useEffect(() => {
    load()
    const timer = window.setInterval(load, 5000)
    const channel = supabase.channel(`speaker-${normalizedSide}-${battleId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'battles', filter: `id=eq.${battleId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crews', filter: `battle_id=eq.${battleId}` }, load)
      .subscribe()
    return () => {
      window.clearInterval(timer)
      supabase.removeChannel(channel)
    }
  }, [battleId, normalizedSide])

  const teams = useMemo(() => orderCircleCrews(crews, normalizedSide, battle?.qualification_order), [crews, normalizedSide, battle?.qualification_order])
  const pairs = useMemo(() => makePairs(teams), [teams])
  const currentIndex = Number(battle?.display_payload?.[normalizedSide === 'A' ? 'idxA' : 'idxB']) || 0
  const current = pairs[currentIndex] || []
  const upcoming = pairs.slice(currentIndex + 1)

  if (loading) return <div className="speaker-empty">Chargement…</div>
  if (!battle) return <div className="speaker-empty">Battle introuvable</div>

  return (
    <main className={`speaker-page ${normalizedSide === 'B' ? 'speaker-page-b' : 'speaker-page-a'}`}>
      <header className="speaker-header">
        <div>
          <div className="speaker-kicker">SPEAKER · QUALIFICATIONS</div>
          <h1>{battle.name}</h1>
          <div className="speaker-meta">Cercle {normalizedSide} · {teams.length} équipe(s) · mise à jour automatique</div>
        </div>
        <div className="speaker-live">● LIVE</div>
      </header>

      <section className="speaker-current">
        <div className="speaker-section-title">MAINTENANT DANS LE CERCLE</div>
        {current.length ? (
          <div className={`speaker-current-teams count-${current.length}`}>
            {current.map((crew, index) => (
              <div key={crew.id} className="speaker-current-slot">
                {index > 0 && <div className="speaker-vs">VS</div>}
                <SpeakerTeam crew={crew} side={normalizedSide} current />
              </div>
            ))}
          </div>
        ) : (
          <div className="speaker-empty-inline">Aucune équipe actuellement dans le cercle.</div>
        )}
      </section>

      <section className="speaker-upcoming">
        <div className="speaker-section-title">À SUIVRE</div>
        {upcoming.length ? (
          <div className="speaker-upcoming-list">
            {upcoming.map((pair, index) => (
              <div className="speaker-upcoming-row" key={`${index}-${pair.map(crew => crew.id).join('-')}`}>
                <div className="speaker-battle-number">BATTLE {currentIndex + index + 2}</div>
                <div className="speaker-upcoming-teams">
                  {pair.map((crew, crewIndex) => (
                    <span key={crew.id}>
                      <b>{crew.sticker || ''}</b> {crew.name}
                      {crewIndex < pair.length - 1 && <em> VS </em>}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="speaker-empty-inline">Aucune équipe en attente.</div>
        )}
      </section>
    </main>
  )
}
