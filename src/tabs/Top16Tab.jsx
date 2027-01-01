import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { COUNTRIES, crewDisplay, flagEmoji } from '../lib/countries'

export default function Top16Tab({ battle, judges, crews }) {
  const topSize = Number(battle.top_size) === 32 ? 32 : 16
  const [scores,           setScores]           = useState({})
  const [scoreDrafts,      setScoreDrafts]      = useState({})
  const [view,             setView]             = useState('scores') // 'scores' | 'ranking'
  const [scoringCypher,    setScoringCypher]    = useState('A')      // cypher sélectionné en notation
  const [judgeAssignments, setJudgeAssignments] = useState({})       // { judgeId: 'A' | 'B' }
  const [guests,           setGuests]           = useState([])
  const [guestForm,        setGuestForm]        = useState({ name: '', member1: '', member2: '', country_code: 'FR' })
  const [validated,        setValidated]        = useState(false)
  const [saving,           setSaving]           = useState(false)
  const [sending,          setSending]          = useState(false)
  const [bracketSent,      setBracketSent]      = useState(false)
  const [publishing,       setPublishing]       = useState(false)
  const [publishedAt,      setPublishedAt]      = useState(null)
  const [selectedWaiting,  setSelectedWaiting]  = useState(new Set())

  useEffect(() => { loadData() }, [battle.id, battle.top_size])

  const loadData = async () => {
    // Scores
    const { data: sData } = await supabase.from('top16_scores').select('*').eq('battle_id', battle.id)
    if (sData) {
      const map = {}
      const drafts = {}
      sData.forEach(s => {
        if (!map[s.crew_id]) map[s.crew_id] = {}
        if (!drafts[s.crew_id]) drafts[s.crew_id] = {}
        map[s.crew_id][s.judge_id] = s.score
        drafts[s.crew_id][s.judge_id] = s.score == null ? '' : String(s.score).replace('.', ',')
      })
      setScores(map)
      setScoreDrafts(drafts)
    }
    // Statut validation
    const { data: bData } = await supabase.from('battles').select('top16_validated').eq('id', battle.id).single()
    if (bData?.top16_validated) setValidated(true)
    const { data: publication } = await supabase
      .from('published_battles')
      .select('published_at, is_published')
      .eq('battle_id', battle.id)
      .maybeSingle()
    setPublishedAt(publication?.is_published ? publication.published_at : null)
    // Guests
    const { data: gData } = await supabase.from('top16_guests').select('*').eq('battle_id', battle.id).order('position')
    if (gData) setGuests(gData)
    // Assignation des juges aux cyphers (pour filtrer en notation)
    const { data: jData } = await supabase.from('judges').select('id, cypher').eq('battle_id', battle.id)
    if (jData) {
      const map = {}
      jData.forEach(j => { if (j.cypher) map[j.id] = j.cypher })
      setJudgeAssignments(map)
    }
  }

  // Total pour un crew = somme de toutes ses notes (tous juges confondus)
  const getTotal = (crewId) =>
    Object.values(scores[crewId] || {}).reduce((a, b) => a + (Number(b) || 0), 0)

  // Juges assignés au cypher sélectionné
  const judgesForCypher = judges.filter(j => judgeAssignments[j.id] === scoringCypher)

  // Équipes du cypher sélectionné
  const crewsForCypher = crews.filter(c => c.cypher === scoringCypher)

  // Crews triés par total décroissant (pour le classement)
  const crewsRanked = useMemo(() =>
    [...crews].map(c => ({ ...c, total: getTotal(c.id) })).sort((a, b) => b.total - a.total),
  [crews, scores])

  const guestCount         = guests.length
  const regularSpotsNeeded = Math.max(0, topSize - guestCount)

  // Zone verte (auto) / zone orange (attente)
  const { autoQualified, waitingList, spotsForWaiting } = useMemo(() => {
    if (crewsRanked.length === 0 || regularSpotsNeeded === 0)
      return { autoQualified: [], waitingList: [], spotsForWaiting: 0 }

    if (crewsRanked.length <= regularSpotsNeeded)
      return { autoQualified: crewsRanked, waitingList: [], spotsForWaiting: 0 }

    const cutoffScore = crewsRanked[regularSpotsNeeded - 1].total
    const aboveCut    = crewsRanked.filter(c => c.total > cutoffScore)
    const atCut       = crewsRanked.filter(c => c.total === cutoffScore)
    const spots       = regularSpotsNeeded - aboveCut.length

    if (spots >= atCut.length)
      return { autoQualified: crewsRanked.slice(0, regularSpotsNeeded), waitingList: [], spotsForWaiting: 0 }

    return { autoQualified: aboveCut, waitingList: atCut, spotsForWaiting: spots }
  }, [crewsRanked, regularSpotsNeeded])

  // Équipes hors TOP ${topSize} (éliminées)
  const eliminatedCrews = useMemo(() => {
    const qualifiedIds = new Set([...autoQualified.map(c => c.id), ...waitingList.map(c => c.id)])
    return crewsRanked.filter(c => !qualifiedIds.has(c.id))
  }, [crewsRanked, autoQualified, waitingList])

  // Les équipes finales pour le bracket
  const finalTeams = useMemo(() => {
    const guestEntries = guests.map(g => ({
      id: 'g_' + g.id, name: g.name,
      member1: g.member1 || '', member2: g.member2 || '',
      isGuest: true, cypher: null, sticker: null, country_code: g.country_code || 'FR', total: null,
    }))
    return [
      ...guestEntries,
      ...autoQualified,
      ...waitingList.filter(c => selectedWaiting.has(c.id)),
    ]
  }, [guests, autoQualified, waitingList, selectedWaiting])

  const canSendToBracket =
    (spotsForWaiting === 0 || selectedWaiting.size >= spotsForWaiting) &&
    finalTeams.length >= topSize

  // Ordre de placement WDSF dans le bracket. L'ordre de classement reste
  // inchangé, seuls les emplacements du premier tour sont organisés pour
  // obtenir la répartition de l'exemple : 1/32, 16/17, 9/24, etc.
  const bracketSeedPairs = (size) => {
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

  // ── Notation (0–10 par demi-point)
  const scoreKey = (crewId, judgeId) => `${crewId}:${judgeId}`

  const handleScoreChange = (crewId, judgeId, value) => {
    const cleaned = String(value).replace(/[^0-9,.]/g, '')
    setScoreDrafts(prev => ({
      ...prev,
      [crewId]: { ...(prev[crewId] || {}), [judgeId]: cleaned },
    }))
  }

  const saveScore = async (crewId, judgeId) => {
    const raw = String(scoreDrafts[crewId]?.[judgeId] ?? '').trim().replace(',', '.')
    if (raw === '') {
      setScores(prev => ({ ...prev, [crewId]: { ...(prev[crewId] || {}), [judgeId]: null } }))
      setSaving(true)
      const { error } = await supabase.from('top16_scores').upsert({
        battle_id: battle.id, crew_id: crewId, judge_id: judgeId, score: null,
      }, { onConflict: 'battle_id,crew_id,judge_id' })
      if (error) alert('Impossible d’enregistrer la note : ' + error.message)
      setSaving(false)
      return
    }

    const parsed = Number(raw)
    const isHalfPoint = Number.isFinite(parsed) && parsed >= 0 && parsed <= 10 && Math.abs(parsed * 2 - Math.round(parsed * 2)) < 1e-9
    if (!isHalfPoint) {
      alert('La note doit être comprise entre 0 et 10, par pas de 0,5.')
      setScoreDrafts(prev => ({
        ...prev,
        [crewId]: { ...(prev[crewId] || {}), [judgeId]: scores[crewId]?.[judgeId] == null ? '' : String(scores[crewId][judgeId]).replace('.', ',') },
      }))
      return
    }

    const num = Math.round(parsed * 2) / 2
    setScores(prev => ({ ...prev, [crewId]: { ...(prev[crewId] || {}), [judgeId]: num } }))
    setScoreDrafts(prev => ({ ...prev, [crewId]: { ...(prev[crewId] || {}), [judgeId]: String(num).replace('.', ',') } }))
    setSaving(true)
    const { error } = await supabase.from('top16_scores').upsert({
      battle_id: battle.id, crew_id: crewId, judge_id: judgeId, score: num,
    }, { onConflict: 'battle_id,crew_id,judge_id' })
    if (error) alert('Impossible d’enregistrer la note : ' + error.message)
    setSaving(false)
  }

  // ── Guests
  const addGuest = async () => {
    if (!guestForm.name.trim()) return
    const { data } = await supabase.from('top16_guests').insert({
      battle_id: battle.id, name: guestForm.name.trim(),
      member1: guestForm.member1.trim(), member2: guestForm.member2.trim(),
      country_code: guestForm.country_code || 'FR',
      position: guests.length,
    }).select().single()
    if (data) setGuests(prev => [...prev, data])
    setGuestForm({ name: '', member1: '', member2: '', country_code: 'FR' })
  }

  const removeGuest = async (id) => {
    await supabase.from('top16_guests').delete().eq('id', id)
    setGuests(prev => prev.filter(g => g.id !== id))
  }

  // ── Sélection liste d'attente
  const toggleWaiting = (crewId) => {
    setSelectedWaiting(prev => {
      const next = new Set(prev)
      if (next.has(crewId)) { next.delete(crewId) }
      else if (next.size < spotsForWaiting) { next.add(crewId) }
      return next
    })
  }

  // ── Publication du classement pour le site WordPress
  const publishRanking = async () => {
    if (crewsRanked.length === 0) return
    setPublishing(true)

    const [{ data: bracketRows }, { data: top16Rows }, { data: judgeRows }] = await Promise.all([
      supabase.from('bracket_slots')
        .select('*')
        .eq('battle_id', battle.id)
        .order('round')
        .order('match_number')
        .order('position'),
      supabase.from('top16_scores')
        .select('crew_id, judge_id, score')
        .eq('battle_id', battle.id),
      supabase.from('judges')
        .select('id, name')
        .eq('battle_id', battle.id),
    ])

    const judgeById = new Map((judgeRows || []).map(judge => [String(judge.id), judge]))
    const votesByCrew = (top16Rows || []).reduce((acc, vote) => {
      if (!acc[vote.crew_id]) acc[vote.crew_id] = []
      acc[vote.crew_id].push({
        judge_id: vote.judge_id,
        judge_name: judgeById.get(String(vote.judge_id))?.name || 'Juge',
        score: vote.score == null ? null : Number(vote.score),
      })
      return acc
    }, {})

    const serializeTeam = (team, position) => ({
      position,
      id: team.id || null,
      name: team.name || '',
      member1: team.member1 || '',
      member2: team.member2 || '',
      country_code: team.country_code || null,
      cypher: team.cypher || null,
      sticker: team.sticker || null,
      total: team.total == null ? null : Number(team.total),
      is_guest: Boolean(team.isGuest),
      judge_votes: votesByCrew[team.id] || [],
    })

    const ranking = crewsRanked.map((team, index) => serializeTeam(team, index + 1))
    const topPublished = finalTeams.map((team, index) => serializeTeam(team, index + 1))
    const timestamp = new Date().toISOString()

    const { error } = await supabase.from('published_battles').upsert({
      battle_id: battle.id,
      battle_name: battle.name,
      battle_date: battle.date || null,
      venue: battle.venue || null,
      is_published: true,
      published_at: publishedAt || timestamp,
      updated_at: timestamp,
      ranking,
      top16: topPublished,
      top_size: topSize,
      bracket: bracketRows || [],
    }, { onConflict: 'battle_id' })

    if (error) {
      alert('Impossible de publier le classement : ' + error.message)
    } else {
      setPublishedAt(publishedAt || timestamp)
      alert('Classement publié sur le site Chill in the city.')
    }
    setPublishing(false)
  }

  const deletePublication = async () => {
    if (!publishedAt || !window.confirm('Supprimer la publication de ce classement du site public ?')) return
    setPublishing(true)
    const { error } = await supabase
      .from('published_battles')
      .delete()
      .eq('battle_id', battle.id)

    if (error) {
      alert('Impossible de supprimer la publication : ' + error.message)
    } else {
      setPublishedAt(null)
      alert('Publication supprimée du site public.')
    }
    setPublishing(false)
  }

  const printRanking = () => {
    const allRanking = [
      ...guests.map(guest => ({ ...guest, isGuest: true, total: null })),
      ...crewsRanked.map(crew => ({ ...crew, isGuest: false })),
    ]
    if (allRanking.length === 0) return

    const safe = (value) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')

    const flagEmoji = (code) => {
      const normalized = String(code || '').trim().toUpperCase()
      if (!/^[A-Z]{2}$/.test(normalized)) return '—'
      return String.fromCodePoint(...[...normalized].map(letter => 127397 + letter.charCodeAt(0)))
    }

    const renderRow = (team, index) => {
      const rank = index + 1
      const isQualified = rank <= topSize
      const dancers = [team.member1, team.member2].filter(Boolean).join(' & ') || '—'
      const country = flagEmoji(team.country_code || team.countryCode || team.country)
      const result = team.isGuest ? 'Guest' : `${safe(team.total ?? 0)} pts`
      return `
        <tr class="${isQualified ? 'qualified' : ''}">
          <td class="rank">${rank}</td>
          <td class="crew-name">${safe(team.name || '—')}</td>
          <td class="country">${country}</td>
          <td class="dancers">${safe(dancers)}</td>
          <td class="result">${result}</td>
        </tr>
      `
    }

    const rows = allRanking.map(renderRow).join('')
    const w = window.open('', '_blank', 'width=900,height=1200')
    if (!w) {
      alert('Autorisez les popups pour imprimer le classement')
      return
    }

    w.document.write(`<!DOCTYPE html><html lang="fr"><head>
      <meta charset="UTF-8" />
      <title>${safe(battle.name)} — Classement complet</title>
      <style>
        *{box-sizing:border-box}
        @page{size:A4 portrait;margin:10mm}
        body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;background:#fff}
        .header{border-bottom:3px solid #111;padding-bottom:8px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:flex-end;gap:16px}
        h1{font-size:20px;margin:0;text-transform:uppercase;letter-spacing:.3px}
        .subtitle{font-size:12px;color:#555;margin-top:4px;text-transform:uppercase;letter-spacing:1px}
        .date{font-size:10px;color:#555;white-space:nowrap}
        table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}
        thead{display:table-header-group}
        th{padding:6px 8px;background:#111;color:#fff;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.5px}
        td{padding:5px 8px;border-bottom:1px solid #d5d5d5;vertical-align:middle;break-inside:avoid}
        tr{break-inside:avoid;page-break-inside:avoid}
        .rank{width:9%;font-weight:700;text-align:center}
        .crew-name{width:25%;font-weight:700;text-transform:uppercase}
        .country{width:9%;font-size:18px;text-align:center}
        .dancers{width:40%;text-transform:none;overflow-wrap:anywhere}
        .result{width:15%;text-align:right;white-space:nowrap;color:#555}
        tr.qualified{font-weight:900;background:#f3f3f3}
        tr.qualified .rank,tr.qualified .crew-name,tr.qualified .dancers,tr.qualified .result{font-weight:900;color:#111}
        .footer{margin-top:10px;padding-top:6px;border-top:1px solid #bbb;font-size:9px;color:#666;text-align:center}
        @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      </style>
    </head><body>
      <div class="header">
        <div><h1>${safe(battle.name)}</h1><div class="subtitle">Classement complet — TOP ${topSize} en gras</div></div>
        <div class="date">${new Date().toLocaleDateString('fr-FR')}</div>
      </div>
      <table>
        <thead><tr><th>Classement</th><th>Crew</th><th>Pays</th><th>Danseur·euses</th><th>Points / statut</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="footer">Les lignes en gras correspondent aux équipes qualifiées dans le TOP ${topSize}.</div>
    </body></html>`)
    w.document.close()
    setTimeout(() => w.print(), 250)
  }

  // ── Envoi au bracket avec seeding + gestion d'erreur
  const sendToBracket = async () => {
    if (!canSendToBracket) return
    setSending(true)
    setBracketSent(false)

    // Supprimer les anciens slots de toutes les manches avant de régénérer
    const { error: delErr } = await supabase
      .from('bracket_slots').delete()
      .eq('battle_id', battle.id)

    if (delErr) {
      alert('Erreur suppression anciens slots : ' + delErr.message)
      setSending(false); return
    }

    // Seeding WDSF : la liste de classement est répartie dans les
    // emplacements du bracket selon le modèle TOP16/TOP32 de référence.
    const inserts = []
    const seedPairs = bracketSeedPairs(topSize)
    for (let i = 0; i < seedPairs.length; i++) {
      const [seedA, seedB] = seedPairs[i]
      const teamA = finalTeams[seedA - 1]
      const teamB = finalTeams[seedB - 1]
      const match = i + 1
      ;[{ t: teamA, pos: 1 }, { t: teamB, pos: 2 }].forEach(({ t, pos }) => {
        inserts.push({
          battle_id:    battle.id,
          round:        1,
          match_number: match,
          position:     pos,
          crew_id:      t.isGuest ? null : t.id,
          team_name:    t.name,
          sticker:      t.sticker  || null,
          cypher:       t.cypher   || null,
          is_guest:     t.isGuest  || false,
          is_winner:    false,
        })
      })
    }

    const { error: insErr } = await supabase.from('bracket_slots').insert(inserts)
    if (insErr) {
      alert('Erreur génération bracket : ' + insErr.message)
      setSending(false); return
    }

    await supabase.from('battles').update({ top16_validated: true }).eq('id', battle.id)
    setValidated(true)
    setBracketSent(true)
    setSending(false)
  }

  // ─────────────────────────────────────────────────
  return (
    <div>
      {/* En-tête */}
      <div className="flex-between" style={{ marginBottom: 20 }}>
        <div className="title-sm">TOP {topSize} — Notation finale</div>
        <div className="flex" style={{ gap: 8 }}>
          {saving && <span className="caption">Enregistrement…</span>}

          {view === 'scores' && (
            <button className="btn btn-white" onClick={() => setView('ranking')}>
              Voir le classement →
            </button>
          )}

          {view === 'ranking' && (
            <>
              <button className="btn btn-ghost" onClick={() => setView('scores')}>← Retour</button>
              <button
                className="btn btn-ghost"
                disabled={publishing || crewsRanked.length === 0}
                onClick={publishRanking}
                style={{
                  color: publishedAt ? 'var(--green)' : 'var(--gold)',
                  borderColor: publishedAt ? 'var(--green-dim)' : 'var(--gold-dim)',
                  opacity: publishing || crewsRanked.length === 0 ? 0.45 : 1,
                }}
              >
                {publishing ? '…' : publishedAt ? '✓ Mettre à jour la publication' : '🌐 Publier le classement'}
              </button>
              <button
                className="btn btn-ghost"
                disabled={guests.length + crewsRanked.length === 0}
                onClick={printRanking}
                style={{ opacity: guests.length + crewsRanked.length > 0 ? 1 : 0.45 }}
              >
                🖨 Imprimer le classement
              </button>
              {publishedAt && (
                <button
                  className="btn btn-ghost"
                  disabled={publishing}
                  onClick={deletePublication}
                  style={{ color: 'var(--red)', borderColor: 'var(--red-dim)', opacity: publishing ? 0.45 : 1 }}
                >
                  🗑 Supprimer la publication
                </button>
              )}
              <button
                className="btn btn-white"
                disabled={!canSendToBracket || sending}
                style={{
                  opacity: canSendToBracket ? 1 : 0.4,
                  cursor: canSendToBracket ? 'pointer' : 'not-allowed',
                  background: validated ? 'transparent' : undefined,
                  color: validated ? 'var(--green)' : undefined,
                  border: validated ? '1px solid var(--green-dim)' : undefined,
                }}
                onClick={sendToBracket}
              >
                {sending ? '…' : validated ? '↺ Regénérer le bracket' : '🏆 Envoyer au bracket'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* ════════ VUE NOTATION ════════ */}
      {view === 'scores' && (
        <div>
          {/* Sélecteur Cypher */}
          <div className="flex-between" style={{ marginBottom: 16 }}>
            <div className="flex" style={{ gap: 8 }}>
              <button
                className="btn btn-sm"
                style={{
                  background: scoringCypher === 'A' ? 'var(--surface)' : 'var(--surface2)',
                  color: scoringCypher === 'A' ? 'var(--text)' : 'var(--text2)',
                  border: `1px solid ${scoringCypher === 'A' ? 'var(--border)' : 'var(--border2)'}`,
                }}
                onClick={() => setScoringCypher('A')}
              >Cercle A</button>
              <button
                className="btn btn-sm"
                style={{
                  background: scoringCypher === 'B' ? 'var(--red-dim)' : 'var(--surface2)',
                  color: scoringCypher === 'B' ? 'var(--red)' : 'var(--text2)',
                  border: `1px solid ${scoringCypher === 'B' ? 'var(--red-dim)' : 'var(--border2)'}`,
                }}
                onClick={() => setScoringCypher('B')}
              >Cercle B</button>
            </div>
            <div className="flex" style={{ gap: 12, alignItems: 'center' }}>
              {judgesForCypher.length > 0
                ? <span className="muted" style={{ fontSize: 12 }}>
                    Juges : <strong>{judgesForCypher.map(j => j.name).join(', ')}</strong>
                  </span>
                : <span className="muted" style={{ fontSize: 12 }}>
                    ⚠️ Aucun juge assigné au Cercle {scoringCypher}
                  </span>
              }
            </div>
          </div>

          <div className="card">
            {crewsForCypher.length === 0
              ? <div className="caption">Aucune équipe dans le Cypher {scoringCypher}.</div>
              : judgesForCypher.length === 0
                ? <div className="caption">Assignez d'abord des juges au Cercle {scoringCypher} dans l'onglet "Qualification & Stats".</div>
                : <div style={{ overflowX: 'auto' }}>
                    <table className="tbl" style={{ minWidth: 400 }}>
                      <thead>
                        <tr>
                          <th>Sticker</th>
                          <th>Crew</th>
                          {judgesForCypher.map(j => (
                            <th key={j.id} style={{ textAlign: 'center' }}>{j.name}</th>
                          ))}
                          <th style={{ textAlign: 'center' }}>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {crewsForCypher.map(c => (
                          <tr key={c.id}>
                            <td>
                              <span className={c.cypher === 'A' ? 'sticker-a' : 'sticker-b'}>{c.sticker}</span>
                            </td>
                            <td style={{ fontWeight: 600, textTransform: 'uppercase' }}>{crewDisplay(c)}</td>
                            {judgesForCypher.map(j => (
                              <td key={j.id} style={{ textAlign: 'center' }}>
                                <input
                                  type="text" inputMode="decimal"
                                  className="input-score"
                                  value={scoreDrafts[c.id]?.[j.id] ?? (scores[c.id]?.[j.id] == null ? '' : String(scores[c.id][j.id]).replace('.', ','))}
                                  onChange={e => handleScoreChange(c.id, j.id, e.target.value)}
                                  onBlur={() => saveScore(c.id, j.id)}
                                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveScore(c.id, j.id) } }}
                                  placeholder="0–10"
                                />
                              </td>
                            ))}
                            <td style={{ textAlign: 'center' }}>
                              <span className="badge-score">{getTotal(c.id)}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
            }
          </div>
        </div>
      )}

      {/* ════════ VUE CLASSEMENT ════════ */}
      {view === 'ranking' && (
        <div>
          {/* Feedback succès */}
          {bracketSent && (
            <div className="alert-ok" style={{ marginBottom: 16 }}>
              ✓ Bracket généré avec succès ! Allez dans l'onglet <strong>Bracket</strong> pour le visualiser.
            </div>
          )}

          {/* Barre de statut */}
          <div style={{
            background: canSendToBracket ? '#0d2d14' : '#1a1200',
            border: `1px solid ${canSendToBracket ? 'var(--green-dim)' : 'var(--gold-dim)'}`,
            borderRadius: 8, padding: '12px 16px', marginBottom: 16, fontSize: 13,
            color: canSendToBracket ? 'var(--green)' : 'var(--gold)',
          }}>
            {canSendToBracket
              ? `✓ ${finalTeams.length} équipes confirmées — prêt à envoyer au bracket`
              : spotsForWaiting > 0
                ? `⏳ Sélectionnez encore ${spotsForWaiting - selectedWaiting.size} équipe(s) dans la liste d'attente`
                : `⏳ ${finalTeams.length} / ${topSize} équipes — inscrivez plus d'équipes`
            }
          </div>

          {/* Ajout guest */}
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="label" style={{ marginBottom: 10 }}>Ajouter un guest (tête de série)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                className="input"
                value={guestForm.name}
                onChange={e => setGuestForm(p => ({ ...p, name: e.target.value }))}
                onKeyDown={e => e.key === 'Enter' && addGuest()}
                placeholder="Nom du crew / guest"
              />
              <select
                className="input"
                value={guestForm.country_code}
                onChange={e => setGuestForm(p => ({ ...p, country_code: e.target.value }))}
              >
                {COUNTRIES.map(country => (
                  <option key={country.code} value={country.code}>{flagEmoji(country.code)} {country.name}</option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="input" style={{ flex: 1 }}
                  value={guestForm.member1}
                  onChange={e => setGuestForm(p => ({ ...p, member1: e.target.value }))}
                  placeholder="Membre 1 (optionnel)" />
                <input className="input" style={{ flex: 1 }}
                  value={guestForm.member2}
                  onChange={e => setGuestForm(p => ({ ...p, member2: e.target.value }))}
                  placeholder="Membre 2 (optionnel)" />
              </div>
            </div>
            <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={addGuest}>+ Ajouter guest</button>
          </div>

          {/* Classement */}
          <div className="card">
            <div className="flex-between" style={{ marginBottom: 16 }}>
              <div className="title-sm">Classement</div>
              <span className="muted">{guestCount + autoQualified.length} / {topSize} confirmés</span>
            </div>

            {/* Guests */}
            {guests.map((g, i) => (
              <div key={g.id} style={{
                display: 'flex', alignItems: 'center',
                padding: '11px 8px', marginBottom: 4, borderRadius: 4,
                background: 'linear-gradient(90deg, #2d1a00 0%, transparent 100%)',
                borderBottom: '1px solid var(--border)',
              }}>
                <div style={{ fontWeight: 900, fontSize: 18, color: 'var(--gold)', width: 36, textAlign: 'center' }}>#{i + 1}</div>
                <span style={{ fontSize: 16, marginRight: 8 }}>⭐</span>
                <span style={{ fontSize: 18, marginRight: 8 }}>{flagEmoji(g.country_code || 'FR')}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--gold)', textTransform: 'uppercase' }}>
                    {g.name} <span style={{ fontSize: 11, fontWeight: 400, opacity: .8 }}>GUEST</span>
                  </div>
                  {(g.member1 || g.member2) && (
                    <div className="caption" style={{ textTransform: 'lowercase' }}>
                      {g.member1}{g.member1 && g.member2 ? ' & ' : ''}{g.member2}
                    </div>
                  )}
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => removeGuest(g.id)}>✕</button>
              </div>
            ))}

            {/* Auto-qualifiés */}
            {autoQualified.map((c, i) => (
              <div key={c.id} style={{
                display: 'flex', alignItems: 'center',
                padding: '11px 0', borderBottom: '1px solid var(--border)',
              }}>
                <div style={{ fontWeight: 900, fontSize: 18, color: 'var(--text2)', width: 36, textAlign: 'center' }}>
                  #{guestCount + i + 1}
                </div>
                <span className={c.cypher === 'A' ? 'sticker-a' : 'sticker-b'} style={{ marginRight: 4 }}>{c.sticker}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, textTransform: 'uppercase' }}>{crewDisplay(c)}</div>
                  <div className="caption" style={{ textTransform: 'lowercase' }}>{c.member1} &amp; {c.member2}</div>
                </div>
                <span className="badge-score">{c.total} pts</span>
              </div>
            ))}

            {/* Liste d'attente */}
            {waitingList.length > 0 && spotsForWaiting > 0 && (
              <>
                <div style={{
                  margin: '16px 0 10px', padding: '10px 14px',
                  background: '#1a1200', border: '1px solid var(--gold-dim)', borderRadius: 6,
                }}>
                  <div style={{ fontSize: 12, color: 'var(--gold)', fontWeight: 700, marginBottom: 2 }}>
                    ⏳ Liste d'attente — Égalité au rang {guestCount + autoQualified.length + 1}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text3)' }}>
                    {spotsForWaiting} place(s) disponible(s) sur {waitingList.length} équipes à égalité
                  </div>
                </div>

                {waitingList.map(c => {
                  const isSelected = selectedWaiting.has(c.id)
                  const isDisabled = !isSelected && selectedWaiting.size >= spotsForWaiting
                  return (
                    <div
                      key={c.id}
                      onClick={() => !isDisabled && toggleWaiting(c.id)}
                      style={{
                        display: 'flex', alignItems: 'center',
                        padding: '11px 10px', marginBottom: 6, borderRadius: 6,
                        cursor: isDisabled ? 'not-allowed' : 'pointer',
                        border: `1px solid ${isSelected ? 'var(--green-dim)' : 'var(--gold-dim)'}`,
                        background: isSelected ? '#0d2d14' : isDisabled ? 'transparent' : 'rgba(255,160,0,0.04)',
                        opacity: isDisabled ? 0.45 : 1,
                        transition: 'all 0.15s',
                      }}
                    >
                      <span className={c.cypher === 'A' ? 'sticker-a' : 'sticker-b'} style={{ marginRight: 4 }}>{c.sticker}</span>
                      <div style={{ flex: 1 }}>
                        <div style={{
                          fontWeight: 700, fontSize: 14, textTransform: 'uppercase',
                          color: isSelected ? 'var(--green)' : 'var(--gold)',
                        }}>
                          {crewDisplay(c)}
                          {isSelected
                            ? <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 400 }}>✓ sélectionné</span>
                            : <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 400, opacity: .6 }}>cliquer pour sélectionner</span>
                          }
                        </div>
                        <div className="caption" style={{ textTransform: 'lowercase' }}>{c.member1} &amp; {c.member2}</div>
                      </div>
                      <span className="badge-score">{c.total} pts</span>
                    </div>
                  )
                })}
              </>
            )}

            {/* Classement complet — équipes hors TOP */}
            {eliminatedCrews.length > 0 && (
              <>
                <div style={{
                  margin: '20px 0 10px',
                  paddingTop: 16,
                  borderTop: '1px solid var(--border2)',
                  fontSize: 11, fontWeight: 600, color: 'var(--text3)',
                  textTransform: 'uppercase', letterSpacing: '1px',
                }}>
                  Hors TOP {topSize}
                </div>
                {eliminatedCrews.map((c, i) => (
                  <div key={c.id} style={{
                    display: 'flex', alignItems: 'center',
                    padding: '9px 0', borderBottom: '1px solid var(--border)',
                    opacity: 0.35,
                  }}>
                    <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--text3)', width: 36, flexShrink: 0, textAlign: 'center' }}>
                      #{guestCount + autoQualified.length + waitingList.length + i + 1}
                    </div>
                    <span className={c.cypher === 'A' ? 'sticker-a' : 'sticker-b'} style={{ marginRight: 4 }}>{c.sticker}</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, textTransform: 'uppercase', color: 'var(--text3)' }}>{crewDisplay(c)}</div>
                      <div className="caption" style={{ textTransform: 'lowercase' }}>{c.member1} &amp; {c.member2}</div>
                    </div>
                    <span style={{ fontSize: 12, color: 'var(--text3)', fontWeight: 600 }}>{c.total} pts</span>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
