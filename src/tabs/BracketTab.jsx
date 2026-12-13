import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'

// ── Constantes bracket flat (style référence)
const TH   = 22    // hauteur d'une boîte équipe
const TW   = 88    // largeur d'une boîte équipe
const GI   = 5     // espace entre team1 et team2 dans le même match
const GB   = 10    // espace entre deux matchs dans un pair
const ARM  = 8     // bras horizontal (boîte → vertical bracket)
const OUT  = 6     // bras de sortie (milieu vertical → col suivante)
const CONN = ARM + OUT  // = 14, padding de chaque côté dans la colonne

// Milieu d'un match (entre T1 center et T2 center)
// T1_CY = TH/2 = 11, T2_CY = TH+GI+TH/2 = 38, MID = 24.5
const MID_Y    = Math.round((TH / 2 + TH + GI + TH / 2) / 2)  // = 24
const MATCH_H  = TH * 2 + GI                                    // = 49

// Alignements calculés
// R1 pair: M1_mid=24, M2_mid=83 → pair_mid=53.5 → R2_PT=53.5-24≈30
const R2_PT  = 30
// R1 P2 starts at 118, P2_mid=171.5 → R2_M2_top=148, R2_M1_bottom=79 → R2_GAP=69
const R2_GAP = 69
// R2 M1_mid=54, M2_mid=172 → SF_mid=113 → R3_PT=89
const R3_PT  = 89

const COL  = CONN * 2 + TW  // = 116px par colonne → 7×116 = 812px total

const LC = '#505050'  // couleur des lignes de bracket

const emptyBracket = (size = 16) => {
  const b = {}
  const rounds = Math.log2(size) + 1
  for (let r = 1; r <= rounds; r++) {
    b[r] = {}
    const matchCount = size / (2 ** r)
    for (let m = 1; m <= matchCount; m++) b[r][m] = { team1: null, team2: null, winner: null }
  }
  return b
}

export default function BracketTab({ battle, crews }) {
  const topSize = Number(battle.top_size) === 32 ? 32 : 16
  const finalRound = Math.log2(topSize) + 1
  const sideRounds = finalRound - 1
  const backgroundKey = `citc_bracket_background_${battle.id}`
  const [validated,     setValidated]     = useState(false)
  const [bracketLocked, setBracketLocked] = useState(false)
  const [top16,         setTop16]         = useState([])
  const [bracket,       setBracket]       = useState(() => emptyBracket(topSize))
  const [selecting,     setSelecting]     = useState(null)
  const [loading,       setLoading]       = useState(true)
  const [locking,       setLocking]       = useState(false)
  const [viewportWidth, setViewportWidth] = useState(() => typeof window === 'undefined' ? 1440 : window.innerWidth)
  const [background, setBackground] = useState(() => {
    try { return typeof window === 'undefined' ? '' : (localStorage.getItem(backgroundKey) || '') } catch (e) { return '' }
  })
  const displayChannelRef = useRef(null)
  const backgroundInputRef = useRef(null)

  useEffect(() => { loadData().catch(error => { console.error('Erreur chargement bracket', error); setValidated(false); setLoading(false) }) }, [battle.id, battle.top_size, crews])

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const loadData = async () => {
    setLoading(true)
    const { data: bData } = await supabase.from('battles')
      .select('top16_validated, bracket_locked').eq('id', battle.id).single()
    if (!bData?.top16_validated) {
      setValidated(false)
      setBracketLocked(false)
      setTop16([])
      setBracket(emptyBracket(topSize))
      setLoading(false)
      return
    }
    setValidated(true)
    setBracketLocked(Boolean(bData?.bracket_locked))

    const [{ data: scoreRows }, { data: guests }] = await Promise.all([
      supabase.from('top16_scores').select('crew_id, score').eq('battle_id', battle.id),
      supabase.from('top16_guests').select('*').eq('battle_id', battle.id).order('position'),
    ])
    const totalsMap = {}
    ;(scoreRows || []).forEach(s => {
      totalsMap[s.crew_id] = (totalsMap[s.crew_id] || 0) + (Number(s.score) || 0)
    })
    const crewsRanked = crews
      .map(c => ({ ...c, total: totalsMap[c.id] || 0, isGuest: false }))
      .sort((a, b) => b.total - a.total)
    const guestEntries = (guests || []).map(g => ({
      id: 'g_'+g.id, name: g.name, member1: g.member1||'', member2: g.member2||'',
      isGuest: true, cypher: null, sticker: null, total: null,
    }))
    setTop16([...guestEntries, ...crewsRanked].slice(0, topSize))

    const { data: slots } = await supabase.from('bracket_slots')
      .select('*').eq('battle_id', battle.id)
    const newB = emptyBracket(topSize)
    if (slots?.length) {
      slots.forEach(s => {
        if (!newB[s.round]?.[s.match_number]) return
        const slotKey = s.position === 1 ? 'team1' : 'team2'
        const team = {
          id: s.crew_id || ('g_'+s.id), name: s.team_name,
          sticker: s.sticker, cypher: s.cypher, isGuest: s.is_guest,
          total: s.crew_id ? (totalsMap[s.crew_id] ?? null) : null,
        }

        // Toujours restaurer l'équipe dans son emplacement, y compris
        // lorsqu'elle a été déclarée gagnante. Sinon, après réouverture
        // du battle, le nom est remplacé par un tiret.
        newB[s.round][s.match_number][slotKey] = team
        if (s.is_winner) newB[s.round][s.match_number].winner = slotKey
      })

      // Reconstituer toute la chaîne des gagnants. Cela permet notamment de
      // remplir la finale TOP32 même si les slots des tours suivants n'ont pas
      // été enregistrés par une ancienne version de l'application.
      for (let round = 1; round < finalRound; round++) {
        for (const matchKey of Object.keys(newB[round] || {})) {
          const match = newB[round][matchKey]
          if (!match?.winner || !match[match.winner]) continue
          const matchNumber = Number(matchKey)
          const nextRound = round + 1
          const nextMatch = Math.ceil(matchNumber / 2)
          const nextSlot = matchNumber % 2 === 1 ? 'team1' : 'team2'
          newB[nextRound][nextMatch][nextSlot] = match[match.winner]
        }
      }
    }
    // Toujours remplacer l’état local, y compris quand tous les slots ont
    // été supprimés avec une équipe.
    setBracket(newB)
    setLoading(false)
  }

  const isTeamPlacedElsewhere = (teamId, except = selecting) => {
    return Object.entries(bracket).some(([roundKey, round]) =>
      Object.entries(round).some(([matchKey, m]) =>
        ['team1', 'team2'].some(slotKey => {
          const isExceptedSlot = except
            && Number(roundKey) === except.round
            && Number(matchKey) === except.match
            && slotKey === except.slot
          return !isExceptedSlot && String(m[slotKey]?.id) === String(teamId)
        })
      )
    )
  }

  const placeTeam = async (team) => {
    if (!selecting || isTeamPlacedElsewhere(team.id)) return
    const { round, match, slot } = selecting
    setBracket(prev => ({ ...prev, [round]: { ...prev[round], [match]: { ...prev[round][match], [slot]: team } } }))
    setSelecting(null)
    await supabase.from('bracket_slots').upsert({
      battle_id: battle.id, round, match_number: match,
      position: slot === 'team1' ? 1 : 2,
      crew_id: team.isGuest ? null : team.id,
      team_name: team.name, sticker: team.sticker||null,
      cypher: team.cypher||null, is_guest: team.isGuest||false, is_winner: false,
    }, { onConflict: 'battle_id,round,match_number,position' })
  }

  const removeTeam = async (round, match, slot) => {
    if (bracketLocked || round !== 1 || !bracket[round]?.[match]?.[slot]) return
    const newB = JSON.parse(JSON.stringify(bracket))
    newB[round][match][slot] = null
    setBracket(newB)
    await supabase.from('bracket_slots').delete()
      .eq('battle_id', battle.id)
      .eq('round', round)
      .eq('match_number', match)
      .eq('position', slot === 'team1' ? 1 : 2)
  }

  const declareWinner = async (round, match, slot) => {
    const winner = bracket[round][match][slot]
    if (!winner) return
    const newB = JSON.parse(JSON.stringify(bracket))
    newB[round][match].winner = slot
    if (round < finalRound) {
      const nr = round + 1, nm = Math.ceil(match / 2), ns = match % 2 === 1 ? 'team1' : 'team2'
      newB[nr][nm][ns] = winner
      await supabase.from('bracket_slots').upsert({
        battle_id: battle.id, round: nr, match_number: nm,
        position: ns === 'team1' ? 1 : 2,
        crew_id: winner.isGuest ? null : winner.id,
        team_name: winner.name, sticker: winner.sticker||null,
        cypher: winner.cypher||null, is_guest: winner.isGuest||false, is_winner: false,
      }, { onConflict: 'battle_id,round,match_number,position' })
    }
    setBracket(newB)
    await supabase.from('bracket_slots').update({ is_winner: true })
      .eq('battle_id', battle.id).eq('round', round).eq('match_number', match)
      .eq('position', slot === 'team1' ? 1 : 2)
  }

  const undoWinner = async (round, match) => {
    const m = bracket[round][match]
    if (!m.winner) return
    const ws = m.winner
    const newB = JSON.parse(JSON.stringify(bracket))
    newB[round][match].winner = null
    await supabase.from('bracket_slots').update({ is_winner: false })
      .eq('battle_id', battle.id).eq('round', round).eq('match_number', match)
      .eq('position', ws === 'team1' ? 1 : 2)
    if (round < finalRound) {
      const nr = round + 1, nm = Math.ceil(match / 2), ns = match % 2 === 1 ? 'team1' : 'team2'
      newB[nr][nm][ns] = null
      newB[nr][nm].winner = null
      await supabase.from('bracket_slots').delete()
        .eq('battle_id', battle.id).eq('round', nr).eq('match_number', nm).eq('position', ns === 'team1' ? 1 : 2)
      await supabase.from('bracket_slots').update({ is_winner: false })
        .eq('battle_id', battle.id).eq('round', nr).eq('match_number', nm)
    }
    setBracket(newB)
  }

  const randomizeBracket = async () => {
    if (bracketLocked || top16.length < topSize) return
    if (!window.confirm(`Mélanger aléatoirement les équipes du TOP ${topSize} dans le bracket ?`)) return

    const shuffled = [...top16].sort(() => Math.random() - 0.5)
    const newB = emptyBracket(topSize)
    shuffled.forEach((team, index) => {
      const match = Math.floor(index / 2) + 1
      const slot = index % 2 === 0 ? 'team1' : 'team2'
      if (newB[1]?.[match]) newB[1][match][slot] = team
    })
    setBracket(newB)
    setSelecting(null)
    setLocking(true)

    await supabase.from('bracket_slots').delete().eq('battle_id', battle.id)
    const inserts = shuffled.map((team, index) => ({
      battle_id: battle.id,
      round: 1,
      match_number: Math.floor(index / 2) + 1,
      position: index % 2 === 0 ? 1 : 2,
      crew_id: team.isGuest ? null : team.id,
      team_name: team.name,
      sticker: team.sticker || null,
      cypher: team.cypher || null,
      is_guest: Boolean(team.isGuest),
      is_winner: false,
    }))
    if (inserts.length) await supabase.from('bracket_slots').insert(inserts)
    setLocking(false)
  }

  const lockBracket = async () => {
    setLocking(true)
    await supabase.from('battles').update({ bracket_locked: true }).eq('id', battle.id)
    setBracketLocked(true)
    setLocking(false)
  }

  const resetBracket = async () => {
    if (!window.confirm('Refaire le bracket va effacer les vainqueurs et les tours déjà avancés. Continuer ?')) return
    setLocking(true)
    await supabase.from('bracket_slots').delete().eq('battle_id', battle.id)
    await supabase.from('battles').update({ bracket_locked: false }).eq('id', battle.id)
    setBracket(emptyBracket(topSize))
    setBracketLocked(false)
    setLocking(false)
  }

  const handleBackgroundImport = (event) => {
    const file = event.target.files?.[0]
    if (!file || !file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result || '')
      setBackground(dataUrl)
      try { localStorage.setItem(backgroundKey, dataUrl) } catch (e) {}
      event.target.value = ''
    }
    reader.readAsDataURL(file)
  }

  const roundLabel = (round) => {
    if (round === finalRound) return 'Finale'
    const entrants = topSize / (2 ** (round - 1))
    if (entrants === 4) return 'Demi-finale'
    if (entrants === 8) return 'Quarts'
    return `1/${entrants / 2} finale`
  }

  const roundMatchNumbers = (round, side) => {
    const totalMatches = topSize / (2 ** round)
    const leftCount = totalMatches / 2
    const start = side === 'left' ? 1 : leftCount + 1
    return Array.from({ length: leftCount }, (_, index) => start + index)
  }

  const roundGap = (round) => (2 ** (round - 1)) * GB + (2 ** (round - 1) - 1) * MATCH_H
  const roundPadding = (round) => round === 1 ? 0 : Math.round((2 ** (round - 1) - 1) * (MATCH_H + GB) / 2)

  const renderAdminColumn = (round, side) => {
    const matches = roundMatchNumbers(round, side)
    const gap = roundGap(round)
    const blocks = []
    for (let i = 0; i < matches.length; i += 2) {
      if (matches[i + 1] == null) blocks.push(renderMatch(round, matches[i], side))
      else blocks.push(renderPair(round, matches[i], matches[i + 1], side, gap))
      if (i + 2 < matches.length) blocks.push(<div key={`gap-${round}-${side}-${i}`} style={{ height: GB }} />)
    }
    return (
      <div key={`${side}-${round}`} style={{ width: COL, flexShrink: 0, paddingLeft: CONN, paddingRight: CONN, paddingTop: roundPadding(round) }}>
        <div style={{ display: 'none' }}>{roundLabel(round)}</div>
        {blocks}
      </div>
    )
  }

  const renderAdminBracket = () => {
    const columns = []
    for (let round = 1; round <= sideRounds; round++) columns.push(renderAdminColumn(round, 'left'))
    columns.push(
      <div key="final-column" style={{ width: COL, flexShrink: 0, paddingLeft: CONN, paddingRight: CONN, paddingTop: roundPadding(sideRounds) }}>
        {renderMatch(finalRound, 1, 'none')}
      </div>
    )
    for (let round = sideRounds; round >= 1; round--) columns.push(renderAdminColumn(round, 'right'))
    return columns
  }

  const allR1Filled = Object.values(bracket?.[1] || {}).every(m => m.team1 && m.team2)
  const champion = bracket[finalRound]?.[1]?.winner ? bracket[finalRound][1][bracket[finalRound][1].winner] : null
  const firstColumnPairs = Math.max(1, topSize / 8)
  const firstColumnHeight = firstColumnPairs * (MATCH_H * 2 + roundGap(1)) + Math.max(0, firstColumnPairs - 1) * GB
  const bracketBaseWidth = COL * (sideRounds * 2 + 1)
  const bracketBaseHeight = Math.max(firstColumnHeight, roundPadding(sideRounds) + MATCH_H) + 18
  const bracketScale = Math.min(2.15, Math.max(0.78, (viewportWidth - 96) / bracketBaseWidth))
  const bracketViewportWidth = bracketBaseWidth * bracketScale
  const bracketViewportHeight = bracketBaseHeight * bracketScale

  useEffect(() => {
    displayChannelRef.current?.postMessage({ bracket, champion, background })
  }, [bracket, champion, background])

  useEffect(() => () => displayChannelRef.current?.close(), [])

  // ─── Rendu d'une boîte équipe individuelle ───────────────────────────────────
  const renderTeamBox = (round, match, slotKey, side) => {
    const m = bracket?.[round]?.[match] || { team1: null, team2: null, winner: null }
    const team = m[slotKey]
    const isWinner = m.winner === slotKey
    const isLoser  = m.winner && m.winner !== slotKey
    const isR1     = round === 1
    const canPlace   = !bracketLocked && round === 1
    const canDeclare = bracketLocked && !m.winner && m.team1 && m.team2

    return (
      <div
        style={{
          position: 'relative',
          height: TH, display: 'flex', alignItems: 'center', gap: 4,
          paddingLeft: 5, paddingRight: 4,
          background: isWinner ? '#122a12' : isR1 ? '#202020' : '#141414',
          border: `1px solid ${isWinner ? '#1e4a1e' : isR1 ? '#363636' : '#222'}`,
          borderRadius: 2, overflow: 'hidden',
          opacity: isLoser ? 0.8 : 1,
          cursor: canDeclare ? 'pointer' : canPlace ? 'pointer' : 'default',
        }}
        onClick={
          canDeclare ? () => declareWinner(round, match, slotKey)
          : canPlace ? () => setSelecting({ round, match, slot: slotKey })
          : undefined
        }
      >
        {canPlace && team && (
          <button
            onClick={(event) => { event.stopPropagation(); removeTeam(round, match, slotKey) }}
            title="Retirer cette équipe"
            style={{
              position: 'absolute', top: 1, right: 2, zIndex: 2,
              width: 14, height: 14, padding: 0, lineHeight: '12px',
              border: '1px solid #555', borderRadius: '50%',
              background: '#111', color: '#aaa', cursor: 'pointer', fontSize: 10,
            }}
          >×</button>
        )}
        {team?.sticker && (
          <span style={{ fontSize: 7, fontWeight: 800, flexShrink: 0, color: team.cypher === 'A' ? '#666' : '#cc0000' }}>
            {team.sticker}
          </span>
        )}
        {team?.isGuest && <span style={{ fontSize: 8, color: 'var(--gold)', flexShrink: 0 }}>⭐</span>}
        <span style={{
          flex: 1, fontSize: 9, fontWeight: team ? 700 : 400,
          textTransform: team ? 'uppercase' : 'none',
          color: isWinner ? '#6aff6a' : team ? '#d0d0d0' : '#444',
          overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
        }}>
          {team ? team.name : (canPlace ? '+ Placer' : '—')}
        </span>
        {team?.total != null && (
          <span style={{ fontSize: 7, color: '#505050', flexShrink: 0 }}>{team.total}p</span>
        )}
        {isWinner && <span style={{ fontSize: 8, color: '#6aff6a', flexShrink: 0, marginLeft: 2 }}>✓</span>}
      </div>
    )
  }

  // ─── Rendu d'un match : 2 boîtes séparées + lignes de bracket ────────────────
  const renderMatch = (round, match, side) => {
    const m = bracket?.[round]?.[match] || { team1: null, team2: null, winner: null }
    const isFinale = round === finalRound
    const canUndo = bracketLocked && !!m.winner

    // Finale : boîte partagée dorée
    if (isFinale) {
      return (
        <div key={`r${round}-m${match}`} style={{ position: 'relative', width: TW }}>
          {canUndo && (
            <button onClick={() => undoWinner(round, match)} style={{
              position: 'absolute', top: 2, right: 2, zIndex: 10,
              background: 'rgba(0,0,0,.8)', border: '1px solid #444',
              borderRadius: 3, padding: '0 3px', fontSize: 7, color: '#888', cursor: 'pointer', lineHeight: '14px',
            }}>↩</button>
          )}
          <div style={{ border: '1px solid var(--gold)', borderRadius: 3, overflow: 'hidden', background: 'var(--surface)', boxShadow: '0 0 10px rgba(212,160,23,.18)' }}>
            {renderTeamBox(round, match, 'team1', 'none')}
            <div style={{ height: 1, background: '#333' }} />
            {renderTeamBox(round, match, 'team2', 'none')}
          </div>
        </div>
      )
    }

    // T1 center, T2 center, midpoint
    const T1_Y = TH / 2 - 0.5
    const T2_Y = TH + GI + TH / 2 - 0.5

    return (
      <div key={`r${round}-m${match}`} style={{ position: 'relative', width: TW }}>
        {canUndo && (
          <button onClick={() => undoWinner(round, match)} style={{
            position: 'absolute', top: 1,
            [side === 'right' ? 'left' : 'right']: side === 'right' ? -18 : 2,
            zIndex: 10, background: 'rgba(0,0,0,.8)', border: '1px solid #333',
            borderRadius: 3, padding: '0 3px', fontSize: 7, color: '#777', cursor: 'pointer', lineHeight: '14px',
          }}>↩</button>
        )}

        {/* Boîte équipe 1 */}
        {renderTeamBox(round, match, 'team1', side)}
        <div style={{ height: GI }} />
        {/* Boîte équipe 2 */}
        {renderTeamBox(round, match, 'team2', side)}

        {/* ── Lignes de bracket ── */}
        {side === 'left' && (
          <>
            {/* Bras horizontal T1 */}
            <div style={{ position: 'absolute', left: TW, top: T1_Y, width: ARM, height: 1, background: LC }} />
            {/* Bras horizontal T2 */}
            <div style={{ position: 'absolute', left: TW, top: T2_Y, width: ARM, height: 1, background: LC }} />
            {/* Ligne verticale reliant T1 et T2 */}
            <div style={{ position: 'absolute', left: TW + ARM - 1, top: T1_Y, height: T2_Y - T1_Y + 1, width: 1, background: LC }} />
            {/* Ligne de sortie (milieu → colonne suivante) */}
            <div style={{ position: 'absolute', left: TW + ARM, top: MID_Y - 0.5, width: OUT, height: 1, background: LC }} />
            {/* Ligne entrante depuis colonne précédente (round > 1) */}
            {round > 1 && (
              <div style={{ position: 'absolute', right: TW, top: MID_Y - 0.5, width: CONN - ARM, height: 1, background: LC }} />
            )}
          </>
        )}
        {side === 'right' && (
          <>
            <div style={{ position: 'absolute', right: TW, top: T1_Y, width: ARM, height: 1, background: LC }} />
            <div style={{ position: 'absolute', right: TW, top: T2_Y, width: ARM, height: 1, background: LC }} />
            <div style={{ position: 'absolute', right: TW + ARM - 1, top: T1_Y, height: T2_Y - T1_Y + 1, width: 1, background: LC }} />
            <div style={{ position: 'absolute', right: TW + ARM, top: MID_Y - 0.5, width: OUT, height: 1, background: LC }} />
            {round > 1 && (
              <div style={{ position: 'absolute', left: TW, top: MID_Y - 0.5, width: CONN - ARM, height: 1, background: LC }} />
            )}
          </>
        )}
      </div>
    )
  }

  // ─── Paire de 2 matchs + connecteur vertical inter-matchs ────────────────────
  const renderPair = (round, mA, mB, side, gap = GB) => {
    const MID_A = MID_Y  // milieu de match A (relatif à renderPair)
    const MID_B = MATCH_H + gap + MID_Y  // milieu de match B

    return (
      <div style={{ position: 'relative' }}>
        {renderMatch(round, mA, side)}
        <div style={{ height: gap }} />
        {renderMatch(round, mB, side)}

        {/* Ligne verticale reliant les sorties des deux matchs */}
        {side === 'left' && (
          <div style={{ position: 'absolute', left: TW + ARM - 1, top: MID_A, height: MID_B - MID_A, width: 1, background: LC }} />
        )}
        {side === 'right' && (
          <div style={{ position: 'absolute', right: TW + ARM - 1, top: MID_A, height: MID_B - MID_A, width: 1, background: LC }} />
        )}
      </div>
    )
  }

  // ─── Affichage écran public ───────────────────────────────────────────────────
  const openDisplayMode = () => {
    const channelName = `citc_bracket_display_${battle.id}`
    const initialState = JSON.stringify({ bracket, champion, background }).replace(/</g, '\\u003c')
    const w = window.open('', '_blank')
    if (!w) { alert('Autorisez les popups pour ouvrir l’affichage du bracket'); return }

    displayChannelRef.current?.close()
    displayChannelRef.current = new BroadcastChannel(channelName)

    const publicColumnConfig = []
    for (let round = 1; round <= sideRounds; round++) {
      publicColumnConfig.push({ id: `leftR${round}`, round, matches: roundMatchNumbers(round, 'left'), label: roundLabel(round) })
    }
    publicColumnConfig.push({ id: 'final', round: finalRound, matches: [1], label: roundLabel(finalRound), final: true })
    for (let round = sideRounds; round >= 1; round--) {
      publicColumnConfig.push({ id: `rightR${round}`, round, matches: roundMatchNumbers(round, 'right'), label: roundLabel(round) })
    }
    const publicGridColumns = publicColumnConfig.length

    const html = `<!DOCTYPE html><html lang="fr"><head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${battle.name} — Bracket écran</title>
      <style>
        *{box-sizing:border-box}
        html,body{width:100vw;height:100vh;margin:0;background:#050505;color:#fff;font-family:Arial,Helvetica,sans-serif;overflow:hidden}
        body{padding:0;background-attachment:fixed;background-size:cover;background-position:center}
        .bracket{width:100vw;height:100vh;min-height:0;padding:clamp(8px,1.4vw,26px);display:grid;grid-template-columns:repeat(${publicGridColumns},minmax(0,1fr));gap:clamp(8px,1.2vw,24px);align-items:stretch;overflow:hidden}
        .round{display:flex;flex-direction:column;justify-content:space-around;gap:clamp(8px,1vh,18px);min-width:0;min-height:0}
        .round>div[id]{display:flex;flex:1;min-height:0;flex-direction:column;justify-content:space-around;gap:clamp(8px,1vh,18px)}
        .round.left{text-align:left}.round.right{text-align:right}
        .round.final{justify-content:center}
        .round.final>div[id]{flex:0 0 auto;min-height:0}
        .round.final #final{display:flex;flex-direction:column;justify-content:center;width:100%}
        .round.final #champion{display:none;width:100%;flex:none !important}
        .match{width:100%;background:#111;border:1px solid #333;border-radius:7px;overflow:hidden;box-shadow:0 4px 18px rgba(0,0,0,.28)}
        .champion-card{width:100%;margin-top:clamp(18px,2.5vh,36px);border:2px solid #f1c84b;border-radius:7px;overflow:hidden;background:#c79617;box-shadow:0 0 22px rgba(212,160,23,.5)}
        .champion-label{padding:clamp(7px,1vh,14px) 10px;background:#c79617;color:#1a1200;font-weight:900;font-size:clamp(9px,1vw,18px);letter-spacing:.04em;text-transform:uppercase;text-align:center}
        .champion-name{padding:clamp(8px,1.2vh,16px) 10px;background:#c79617;color:#1a1200;font-weight:900;text-transform:uppercase;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:clip;text-align:center}
        .final .match{border-color:#c79617;box-shadow:0 0 18px rgba(212,160,23,.2)}
        .team{min-height:clamp(34px,5.2vh,68px);display:flex;align-items:center;justify-content:center;padding:6px 10px;font-size:clamp(9px,1.35vw,28px);font-weight:800;text-align:center;text-transform:uppercase;line-height:1.05;white-space:normal;overflow-wrap:anywhere;word-break:break-word;overflow:hidden}
        .team + .team{border-top:1px solid #333}
        .team.pending{color:#555;font-weight:600;text-transform:none}
        .team.win{background:#111;color:#fff}
        .team.los{background:#111;color:#fff;opacity:.3}
        .round-label{display:none}
        @media (max-width:900px){.bracket{grid-template-columns:repeat(${publicGridColumns},minmax(120px,1fr));overflow-x:hidden}.team{font-size:clamp(8px,1.6vw,16px)}}
      </style>
      </head><body>
        <div class="bracket">
          ${publicColumnConfig.map(column => `<div class="round ${column.final ? 'final' : column.id.startsWith('left') ? 'left' : 'right'}"><div class="round-label">${column.label}</div><div id="${column.id}"></div>${column.final ? '<div id="champion" class="champion-card" style="display:none"><div class="champion-label">CHAMPION</div><div id="championName" class="champion-name"></div></div>' : ''}</div>`).join('')}
        </div>
        <script>
          const initial = ${initialState};
          const columnConfig = ${JSON.stringify(publicColumnConfig)};
          const channel = new BroadcastChannel(${JSON.stringify(channelName)});
          const backgroundKey = ${JSON.stringify(`citc_bracket_background_${battle.id}`)};
          const applyBackground = (dataUrl) => {
            document.body.style.backgroundImage = dataUrl
              ? 'url("' + dataUrl + '")'
              : '';
            document.body.style.backgroundSize = dataUrl ? 'cover' : '';
            document.body.style.backgroundPosition = dataUrl ? 'center' : '';
            document.body.style.backgroundAttachment = dataUrl ? 'fixed' : '';
            try { dataUrl ? localStorage.setItem(backgroundKey, dataUrl) : localStorage.removeItem(backgroundKey); } catch (e) {}
          };
          try {
            const savedBackground = initial.background || localStorage.getItem(backgroundKey);
            if (savedBackground) applyBackground(savedBackground);
          } catch (e) {}
          const esc = (value) => String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
          const fitGlobalFontSize = (names, maxSize, minSize, maxWidth) => {
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            context.font = '800 ' + maxSize + 'px Arial, Helvetica, sans-serif';
            const widest = Math.max(1, ...names.map(name => context.measureText(String(name || '')).width));
            return widest <= maxWidth ? maxSize : Math.max(minSize, Math.floor(maxSize * maxWidth / widest));
          };
          const matchHtml = (m, fontSize) => {
            const match = m || { team1:null, team2:null, winner:null };
            const row = (team, slot) => {
              const win = match.winner === slot;
              const los = match.winner && match.winner !== slot;
              const cls = win ? ' win' : los ? ' los' : (!team ? ' pending' : '');
              return '<div class="team' + cls + '" style="font-size:' + fontSize.toFixed(1) + 'px">' + (team ? esc(team.name) : 'À déterminer') + '</div>';
            };
            return '<div class="match">' + row(match.team1,'team1') + row(match.team2,'team2') + '</div>';
          };
          const renderColumn = (id, data, round, matches, fontSize) => {
            document.getElementById(id).innerHTML = matches.map(m => matchHtml(data.bracket?.[round]?.[m], fontSize)).join('');
          };
          const renderChampion = (data, fontSize) => {
            const championCard = document.getElementById('champion');
            const championNameEl = document.getElementById('championName');
            const championName = data.champion?.name || '';
            const hasChampion = Boolean(championName);
            championCard.style.display = hasChampion ? 'block' : 'none';
            championNameEl.textContent = championName;
            championNameEl.style.fontSize = fontSize.toFixed(1) + 'px';
          };
          const render = (data) => {
            const allTeams = Object.values(data.bracket || {})
              .flatMap(round => Object.values(round || {}))
              .flatMap(match => [match?.team1, match?.team2])
              .filter(Boolean);
            const allNames = allTeams.map(team => String(team.name || ''));
            if (data.champion?.name) allNames.push(String(data.champion.name));
            const longestName = Math.max(1, ...allNames.map(name => name.length));
            const padding = Math.max(16, window.innerWidth * 0.028);
            const gap = Math.max(8, window.innerWidth * 0.012);
            const boxWidth = (window.innerWidth - (padding * 2) - (gap * (columnConfig.length - 1))) / columnConfig.length;
            const usableWidth = Math.max(44, boxWidth - 22);
            // Une seule taille globale, calculée à partir du nom le plus long.
            // Elle augmente pour les noms courts, mais reste assez petite pour
            // que le nom le plus long reste dans sa case.
            const fontSize = fitGlobalFontSize(allNames, 22, 9, usableWidth);
            columnConfig.forEach(column => renderColumn(column.id, data, column.round, column.matches, fontSize));
            renderChampion(data, fontSize);
          };
          render(initial);
          channel.onmessage = (event) => {
            if (event.data.background !== undefined) applyBackground(event.data.background);
            render(event.data);
          };
        </script>
      </body></html>`
    w.document.write(html)
    w.document.close()
    w.focus()
    displayChannelRef.current.postMessage({ bracket, champion, background })
  }

  // ─── Impression ──────────────────────────────────────────────────────────────
  const printBracket = () => {
    const S = 30, M = 61, G1 = 8, G2 = 77
    const PT2 = Math.round((M + G1) / 2), PT3 = Math.round(PT2 + (M + G2) / 2)
    const CW = 145, CN = 10, CP = CW + CN * 2
    const row = (t, w, l) => {
      if (!t) return `<div class="slot"><span class="nm" style="color:#aaa">—</span></div>`
      const name = String(t.name || '')
      const hasPoints = t.total != null
      const availableWidth = CW - 10 - 20 - (hasPoints ? 27 : 0)
      const nameSize = Math.max(4.5, Math.min(9, availableWidth / Math.max(name.length * 0.56, 1)))
      return `<div class="slot${w?' win':l?' los':''}"><span class="stk">${t.sticker||''}</span><span class="nm" style="font-size:${nameSize.toFixed(1)}px">${name}</span>${hasPoints?`<span class="pts">${t.total}p</span>`:''}${w?'<span class="ck">✓</span>':''}</div>`
    }
    const card = (r, m, s, f=false) => {
      const mm = bracket[r]?.[m]; if(!mm) return ''
      const t1W=mm.winner==='team1',t2W=mm.winner==='team2'
      const hc = s==='left'?`<div class="ch" style="right:${-CN}px;top:${S/2}px;width:${CN}px"></div>`:s==='right'?`<div class="ch" style="left:${-CN}px;top:${S/2}px;width:${CN}px"></div>`:''
      return `<div style="position:relative"><div class="mc${f?' fn':''}">${row(mm.team1,t1W,t2W)}<div class="dv"></div>${row(mm.team2,t2W,t1W)}</div>${hc}</div>`
    }
    const pair = (r, a, b, s, g) => {
      const vH=M+g; const vc=s==='left'?`<div class="cv" style="right:${-CN}px;top:${S/2}px;height:${vH}px"></div>`:`<div class="cv" style="left:${-CN}px;top:${S/2}px;height:${vH}px"></div>`
      return `<div style="position:relative">${card(r,a,s)}<div style="height:${g}px"></div>${card(r,b,s)}${vc}</div>`
    }
    const printRoundNumbers = (round, side) => {
      const totalMatches = topSize / (2 ** round)
      const leftCount = totalMatches / 2
      const start = side === 'left' ? 1 : leftCount + 1
      return Array.from({ length: leftCount }, (_, index) => start + index)
    }
    const printGap = round => (2 ** (round - 1)) * G1 + (2 ** (round - 1) - 1) * M
    const printPadding = round => round === 1 ? 0 : Math.round((2 ** (round - 1) - 1) * (M + G1) / 2)
    const printColumn = (round, side) => {
      const matches = printRoundNumbers(round, side)
      const gap = printGap(round)
      const blocks = []
      for (let i = 0; i < matches.length; i += 2) {
        if (matches[i + 1] == null) blocks.push(card(round, matches[i], side))
        else blocks.push(pair(round, matches[i], matches[i + 1], side, gap))
        if (i + 2 < matches.length) blocks.push(`<div style="height:${G1}px"></div>`)
      }
      return `<div style="width:${CP}px;flex-shrink:0;padding:${printPadding(round)}px ${CN}px 0">${blocks.join('')}</div>`
    }
    const colsParts = []
    for (let round = 1; round <= sideRounds; round++) colsParts.push(printColumn(round, 'left'))
    colsParts.push(`<div style="width:${CP}px;flex-shrink:0;padding:${printPadding(sideRounds)}px ${CN}px 0">${card(finalRound,1,'none',true)}</div>`)
    for (let round = sideRounds; round >= 1; round--) colsParts.push(printColumn(round, 'right'))
    const cols = colsParts.join('')
    const html = `<!DOCTYPE html><html><head><title>${battle.name} — Bracket</title>
<style>@page{size:A4 landscape;margin:8mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;margin:0;width:100%;text-align:center}
.bracket-print{width:100%;display:flex;justify-content:center;overflow:visible}
.bracket-content{display:flex;align-items:flex-start;width:max-content}
.mc{background:#fff;border:1px solid #ccc;border-radius:2px;overflow:hidden;width:${CW}px}
.mc.fn{border:2px solid goldenrod}
.slot{height:${S}px;display:flex;align-items:center;padding:0 5px;gap:3px;font-size:9px}
.slot.win{background:#e8f5e9}.slot.los{opacity:.8;text-decoration:none}
.nm{flex:1;min-width:0;font-weight:700;overflow:visible;white-space:nowrap;text-overflow:clip;text-transform:uppercase}
.pts{font-size:8px;color:#999;font-weight:400}.stk{font-size:8px;font-weight:800;color:#777;min-width:20px}
.ck{color:#2e7d32;font-weight:900}.dv{height:1px;background:#e0e0e0}
.ch{position:absolute;height:1px;background:#999}.cv{position:absolute;width:1px;background:#999}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style>
</head><body>
<div style="text-align:center;margin-bottom:8px"><div style="font-size:14px;font-weight:900;text-transform:uppercase">${battle.name}</div>
<div style="font-size:9px;color:#777">TOP ${topSize} — ${new Date().toLocaleDateString('fr-FR')}</div></div>
<div class="bracket-print"><div class="bracket-content">${cols}</div></div>
${champion?`<div style="text-align:center;margin-top:10px;padding:6px;background:#fffbea;border:2px solid gold;border-radius:4px;font-weight:900;font-size:12px;text-transform:uppercase">🏆 ${champion.name}</div>`:''}
</body></html>`
    const w = window.open('', '_blank'); if (!w) { alert('Autorisez les popups'); return }
    w.document.write(html); w.document.close(); w.print()
  }

  if (loading) return <div className="caption" style={{ padding: 24 }}>Chargement…</div>
  if (!validated) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '48px 24px' }}>
        <div style={{ fontSize: 32, marginBottom: 16 }}>🔒</div>
        <div className="title-sm" style={{ marginBottom: 8 }}>Bracket non généré</div>
        <div className="muted">Allez dans l'onglet TOP {topSize} → Voir le classement → Envoyer au bracket.</div>
      </div>
    )
  }

  return (
    <div>
      {/* ── Bannière avant lancement ── */}
      {!bracketLocked && (
        <div style={{
          background: allR1Filled ? '#0d2d14' : '#1a1200',
          border: `1px solid ${allR1Filled ? 'var(--green-dim)' : 'var(--gold-dim)'}`,
          borderRadius: 8, padding: '10px 16px', marginBottom: 10,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
        }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, color: allR1Filled ? 'var(--green)' : 'var(--gold)' }}>
              {allR1Filled ? '✓ Bracket complet — prêt à lancer' : '⏳ Slots encore vides'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2 }}>
              {allR1Filled ? 'Repositionnez si besoin, puis lancez.' : 'Cliquez sur les slots vides pour placer une équipe.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn btn-ghost btn-sm"
              style={{ padding: '8px 14px', color: 'var(--gold)', borderColor: 'var(--gold-dim)', opacity: top16.length >= topSize ? 1 : 0.4 }}
              disabled={top16.length < topSize || locking} onClick={randomizeBracket}>
              {locking ? '…' : '🎲 Aléatoire'}
            </button>
            <button className="btn btn-white"
              style={{ padding: '8px 20px', fontWeight: 800, opacity: allR1Filled ? 1 : 0.4 }}
              disabled={!allR1Filled || locking} onClick={lockBracket}>
              {locking ? '…' : '🚀 Lancer le battle'}
            </button>
          </div>
        </div>
      )}

      {bracketLocked && !champion && (
        <div className="alert-ok" style={{ marginBottom: 8, fontSize: 11, padding: '7px 12px' }}>
          🚀 Battle lancé — cliquez sur un nom pour déclarer le vainqueur. ↩ pour annuler.
        </div>
      )}

      {/* ── Champion ── */}
      {champion && (
        <div style={{
          background: 'var(--gold)',
          border: '1px solid var(--gold)', borderRadius: 8,
          padding: '10px 20px', marginBottom: 10, textAlign: 'center',
        }}>
          <div style={{ fontSize: 9, letterSpacing: '2px', textTransform: 'uppercase', color: '#1a1200', marginBottom: 4 }}>🏆 Champion</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: '#1a1200', textTransform: 'uppercase' }}>{champion.name}</div>
        </div>
      )}

      {/* ── Actions bracket ── */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 6 }}>
        {bracketLocked && (
          <button className="btn btn-ghost btn-sm" onClick={resetBracket} disabled={locking}
            style={{ color: 'var(--gold)', borderColor: 'var(--gold-dim)' }}>
            {locking ? '…' : '↻ Refaire le bracket'}
          </button>
        )}
        <label className="btn btn-ghost btn-sm" htmlFor="bracketBackgroundInput">🖼 Importer un fond</label>
        <input
          ref={backgroundInputRef}
          id="bracketBackgroundInput"
          type="file"
          accept="image/*"
          onChange={handleBackgroundImport}
          style={{ display: 'none' }}
        />
        <button className="btn btn-ghost btn-sm" onClick={openDisplayMode}>🖥 Afficher</button>
        <button className="btn btn-ghost btn-sm" onClick={printBracket}>🖨 Imprimer</button>
      </div>

      {/* ══════ BRACKET ══════ */}
      <div style={{
        position: 'relative', left: '50%', transform: 'translateX(-50%)',
        width: bracketViewportWidth, height: bracketViewportHeight,
        marginBottom: 18, overflow: 'visible',
      }}>
        <div style={{
          display: 'flex', alignItems: 'flex-start', userSelect: 'none',
          width: bracketBaseWidth, transform: `scale(${bracketScale})`, transformOrigin: 'top left',
        }}>

        {renderAdminBracket()}

        </div>
      </div>

      {/* ── Modale sélection équipe ── */}
      {selecting && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.88)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16 }}>
          <div className="card" style={{ width: '100%', maxWidth: 440 }}>
            <div className="flex-between" style={{ marginBottom: 14 }}>
              <div className="title-sm">Choisir une équipe</div>
              <button className="btn btn-ghost btn-sm" onClick={() => setSelecting(null)}>✕</button>
            </div>
            {top16.map(t => {
              const alreadyPlaced = isTeamPlacedElsewhere(t.id)
              return (
                <div key={t.id} style={{
                  display: 'flex', alignItems: 'center', padding: '8px 0',
                  borderBottom: '1px solid var(--border)', gap: 8,
                  cursor: alreadyPlaced ? 'not-allowed' : 'pointer',
                  opacity: alreadyPlaced ? 0.35 : 1,
                }}
                  onClick={() => !alreadyPlaced && placeTeam(t)}>
                  {t.sticker && <span className={t.cypher === 'A' ? 'sticker-a' : 'sticker-b'}>{t.sticker}</span>}
                  {t.isGuest && <span style={{ color: 'var(--gold)', fontSize: 15 }}>⭐</span>}
                  <span style={{ flex: 1, fontWeight: 600, textTransform: 'uppercase', color: t.isGuest ? 'var(--gold)' : 'var(--text)' }}>{t.name}</span>
                  {alreadyPlaced
                    ? <span style={{ fontSize: 10, color: 'var(--green)' }}>✓ Déjà placé</span>
                    : t.total != null && <span style={{ fontSize: 11, color: 'var(--text3)' }}>{t.total} pts</span>}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
