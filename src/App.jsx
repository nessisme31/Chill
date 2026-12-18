import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import LoginPage   from './pages/LoginPage'
import HomePage    from './pages/HomePage'
import ConfigPage  from './pages/ConfigPage'
import BattlePage  from './pages/BattlePage'
import PublicLivePage from './pages/PublicLivePage'
import SpeakerPage from './pages/SpeakerPage'

const CREDENTIALS = { email: 'nessisme@gmail.com', password: '1234ness' }

function formatAdminSyncTime(value) {
  if (!value) return 'jamais'
  try {
    return new Date(value).toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return 'inconnue'
  }
}

function AdminConnectionStatus() {
  const [status, setStatus] = useState('connecting')
  const [lastSync, setLastSync] = useState(null)
  const channelRef = useRef(null)
  const retryTimerRef = useRef(null)
  const pingInFlightRef = useRef(false)

  useEffect(() => {
    let active = true

    const ping = async () => {
      if (!active || pingInFlightRef.current) return
      pingInFlightRef.current = true
      try {
        const { error } = await supabase.from('battles').select('id').limit(1)
        if (error) throw error
        if (active) {
          setStatus('connected')
          setLastSync(new Date().toISOString())
        }
      } catch (error) {
        if (active) {
          console.warn('Connexion Supabase admin indisponible', error)
          setStatus(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting')
        }
      } finally {
        pingInFlightRef.current = false
      }
    }

    const scheduleRetry = () => {
      if (!active || retryTimerRef.current) return
      setStatus('reconnecting')
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null
        subscribe()
        void ping()
      }, 2500)
    }

    const subscribe = () => {
      if (!active) return
      if (channelRef.current) supabase.removeChannel(channelRef.current)
      channelRef.current = supabase
        .channel(`admin-connection-${Date.now()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'battles' }, () => { void ping() })
        .subscribe(channelStatus => {
          if (!active) return
          if (channelStatus === 'SUBSCRIBED') {
            void ping()
          } else if (channelStatus === 'CHANNEL_ERROR' || channelStatus === 'TIMED_OUT' || channelStatus === 'CLOSED') {
            scheduleRetry()
          }
        })
    }

    const handleOnline = () => {
      setStatus('reconnecting')
      subscribe()
      void ping()
    }

    const handleOffline = () => setStatus('offline')
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        subscribe()
        void ping()
      }
    }

    void ping()
    subscribe()
    const timer = window.setInterval(() => { void ping() }, 10000)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      active = false
      window.clearInterval(timer)
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      document.removeEventListener('visibilitychange', handleVisibility)
      if (channelRef.current) supabase.removeChannel(channelRef.current)
    }
  }, [])

  const labels = {
    connected: 'Connecté',
    connecting: 'Connexion…',
    reconnecting: 'Reconnexion…',
    offline: 'Hors ligne',
  }

  return (
    <div className={`admin-connection-bar admin-connection-${status}`} role="status" aria-live="polite">
      <span className="admin-connection-dot" />
      <strong>{labels[status] || 'Reconnexion…'}</strong>
      <span>Dernière vérification : {formatAdminSyncTime(lastSync)}</span>
    </div>
  )
}

export default function App() {
  // Auth persistée en localStorage → survit au refresh
  const [isLoggedIn, setIsLoggedIn]       = useState(() => localStorage.getItem('citc_auth') === '1')
  const [page, setPage]                   = useState('home')
  const [currentBattle, setCurrentBattle] = useState(null)
  const [editingBattle, setEditingBattle] = useState(null)

  const handleLogin = () => {
    localStorage.setItem('citc_auth', '1')
    setIsLoggedIn(true)
  }

  const goHome    = ()  => setPage('home')
  const goConfig  = (b) => { setEditingBattle(b ?? null); setPage('config') }
  const goBattle  = (b) => { setCurrentBattle(b);         setPage('battle') }

  const liveMatch = window.location.pathname.match(/^\/live\/([^/]+)\/?$/)
  if (liveMatch) {
    return <PublicLivePage battleId={decodeURIComponent(liveMatch[1])} />
  }

  const speakerMatch = window.location.pathname.match(/^\/speaker\/([AB])\/([^/]+)\/?$/i)
  if (speakerMatch) {
    return <SpeakerPage side={speakerMatch[1].toUpperCase()} battleId={decodeURIComponent(speakerMatch[2])} />
  }

  if (!isLoggedIn) {
    return <LoginPage credentials={CREDENTIALS} onLogin={handleLogin} />
  }

  let adminContent
  if (page === 'config') {
    adminContent = (
      <ConfigPage
        battle={editingBattle}
        onSave={(b) => goBattle(b)}
        onCancel={goHome}
      />
    )
  }

  if (page === 'battle') {
    adminContent = (
      <BattlePage
        battle={currentBattle}
        onPause={goHome}
        onConfig={() => goConfig(currentBattle)}
        onClose={goHome}
        onUpdate={(b) => setCurrentBattle(b)}
      />
    )
  }

  if (!adminContent) {
    adminContent = (
      <HomePage
        onNewBattle={() => goConfig(null)}
        onOpenBattle={(b) => goBattle(b)}
      />
    )
  }

  return (
    <div className="admin-app-shell">
      <AdminConnectionStatus />
      {adminContent}
    </div>
  )
}
