import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import api, { setApiAuthErrorHandler } from '../services/api';
import { indexSubstationFeeders, parseConnectorKw } from '../utils/gridHelpers';
import { INITIAL_STATIONS } from '../data/mockData';
import { auth as firebaseAuth } from '../firebase/firebaseConfig';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from 'firebase/auth';



const GridAppContext = createContext(null);

const INACTIVE_SESSION_STATE = {
  id: null,
  isActive: false,
  stationId: null,
  stationName: null,
  substationId: null,
  slotId: null,
  vehicle: null,
  batteryPct: null,
  targetPct: null,
  energyDeliveredKwh: 0,
  requestedPowerKw: null,
  maxVehiclePowerKw: null,
  portRatedKw: null,
  gridAllocatedKw: null,
  feederCapKw: null,
  allocationMode: null,
  limitReason: null,
  nominalPowerKw: null,
  currentPowerKw: 0,
  minViablePowerKw: null,
  pauseReason: null,
  pricingPerKwh: null,
  priority: 'NORMAL',
  departureTime: null,
  durationSeconds: 0,
  startTime: null,
  connector: null,
  estimatedMinutesRemaining: null,
  status: 'IDLE', // 'IDLE' | 'CHARGING' | 'THROTTLED' | 'PAUSED' | 'COMPLETED' | 'STOPPED'
  costSoFar: null
};

export function GridAppProvider({ children }) {
  // Auth state: starts in loading mode while Firebase Auth state is resolved
  const [auth, setAuth] = useState({
    isAuthenticated: false,
    isGuest: true,
    role: 'guest',
    profileSynced: false,
    profileSyncError: null,
    user: {
      uid: null,
      name: 'Guest Explorer',
      role: 'guest'
    },
    loading: true
  });

  // Admin View Mode: for authenticated administrators to toggle between SCADA Admin and EV Driver view
  const [adminViewMode, setAdminViewMode] = useState('admin'); // 'admin' | 'user'

  // Navigation state
  const [userNavTab, setUserNavTab] = useState('stations'); // default to 'stations' for guests, updated to 'overview' on login
  const [adminNavTab, setAdminNavTab] = useState('overview'); // 'overview' | 'telemetry' | 'ev-queue' | 'ai-management' | 'alerts'

  // Telemetry & per-substation feeder state (single backend source of truth; null when unavailable)
  const [telemetry, setTelemetry] = useState({
    substationId: null,
    voltage: null,
    current: null,
    evCurrentA: null,
    externalLoadA: null,
    feederCurrentA: null,
    feederLimitA: 400,
    feederCapKw: 256.95,
    warningThresholdPct: 80,
    criticalThresholdPct: 95,
    headroomA: null,
    headroomKw: null,
    overloadA: null,
    aggregateDemandKw: null,
    aggregateAllocatedKw: null,
    aggregateDeliveredKw: null,
    temperature: null,
    action: 'NORMAL',
    thresholdState: null,
    protectionActive: false,
    protectionState: 'NORMAL',
    transformerUtilization: null,
    utilizationPct: null,
    frequency: null,
    substations: [],
    activeAllocations: [],
    throttledSessions: [],
    electricalModel: null,
    demoMode: false,
    demoScenario: 'OFF',
    backendConnected: false,
    error: null
  });

  const [voltageHistory, setVoltageHistory] = useState([]);
  const [loadHistory, setLoadHistory] = useState([]);
  const telemetrySeqRef = useRef(0);
  const telemetryInFlightRef = useRef(false);
  const lastBackendSigRef = useRef('');
  const profileSyncInFlightRef = useRef(new Map());

  const ensureBackendUserProfile = useCallback(async ({ uid, name, email } = {}) => {
    const normalizedUid = typeof uid === 'string' ? uid.trim() : '';
    const normalizedEmail = typeof email === 'string' ? email.trim() : '';

    if (!normalizedUid || !normalizedEmail) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_USER_PROFILE',
        error: 'Authenticated account requires a valid Firebase UID and email before backend profile sync.'
      };
    }

    if (profileSyncInFlightRef.current.has(normalizedUid)) {
      return profileSyncInFlightRef.current.get(normalizedUid);
    }

    const syncPromise = (async () => {
      try {
        // Omit elevated role claims on client sync; backend preserves existing admin role
        // and defaults newly registered users to 'user'.
        const syncedProfile = await api.upsertUserProfile({
          uid: normalizedUid,
          name: typeof name === 'string' && name.trim() ? name.trim() : undefined,
          email: normalizedEmail
        });

        setAuth(prev => (
          prev.user?.uid === normalizedUid
            ? {
                ...prev,
                profileSynced: true,
                profileSyncError: null
              }
            : prev
        ));

        return { ok: true, status: 200, profile: syncedProfile };
      } catch (err) {
        const status = err?.response?.status || 503;
        const code = err?.response?.data?.code || 'PROFILE_SYNC_FAILED';
        const error =
          err?.response?.data?.error ||
          err?.message ||
          'Unable to synchronize user profile with PostgreSQL backend.';

        setAuth(prev => (
          prev.user?.uid === normalizedUid
            ? {
                ...prev,
                profileSynced: false,
                profileSyncError: error
              }
            : prev
        ));

        return { ok: false, status, code, error };
      } finally {
        profileSyncInFlightRef.current.delete(normalizedUid);
      }
    })();

    profileSyncInFlightRef.current.set(normalizedUid, syncPromise);
    return syncPromise;
  }, []);

  // Grid Stress Simulation & Admin Control Feedback
  const [isStressSimulated, setIsStressSimulated] = useState(false);
  const [controlError, setControlError] = useState(null);
  const clearControlError = useCallback(() => setControlError(null), []);

  // Light/Dark Theme state (Default: 'light')
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('voltgrid_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });

  const toggleTheme = useCallback(() => {
    setTheme(prev => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      if (theme === 'dark') {
        root.classList.add('dark');
        root.classList.remove('light');
      } else {
        root.classList.remove('dark');
        root.classList.add('light');
      }
      try {
        localStorage.setItem('voltgrid_theme', theme);
      } catch {
        // ignore storage restrictions
      }
    }
  }, [theme]);

  // Stations & EV queue state
  const [stations, setStations] = useState(INITIAL_STATIONS);
  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const [stationsRefreshing, setStationsRefreshing] = useState(false);
  const [stationsLastUpdated, setStationsLastUpdated] = useState(null);
  const [stationsSyncStatus, setStationsSyncStatus] = useState('idle'); // 'idle' | 'synced' | 'offline'
  const stationsRefreshInFlightRef = useRef(false);
  const [evQueue, setEvQueue] = useState([]);
  const [history, setHistory] = useState([]);
  const [events, setEvents] = useState([]);
  const [eventsRefreshing, setEventsRefreshing] = useState(false);
  const [eventsLastUpdated, setEventsLastUpdated] = useState(null);
  const [eventsSyncStatus, setEventsSyncStatus] = useState('idle'); // 'idle' | 'synced' | 'offline'
  const eventsRefreshInFlightRef = useRef(false);
  const authRef = useRef(auth);
  authRef.current = auth;
  const isAdminRef = useRef(false);
  isAdminRef.current = Boolean(auth.isAuthenticated && auth.role === 'admin');

  const [activeSession, setActiveSession] = useState(INACTIVE_SESSION_STATE);

  // Selected station for modal/detail view
  const [selectedStationId, setSelectedStationId] = useState(null);

  // Helper to append real-time event (local log; persisted to backend only when authenticated)
  const addEvent = useCallback((message, type = 'INFO', source = 'Rule-Based Load Management') => {
    const newEvt = {
      id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      type,
      source,
      message
    };
    setEvents(prev => [newEvt, ...prev.slice(0, 29)]);
    if (firebaseAuth.currentUser) {
      api.addEvent(newEvt).catch(() => {
        // Ignore non-critical audit log sync errors if offline
      });
    }
  }, []);

  // Initial load: Fetch ONLY public station discovery and public SCADA telemetry trends
  useEffect(() => {
    let isMounted = true;
    const loadInitialBackendData = async () => {
      try {
        const [stationsRes, telemetryHistRes] = await Promise.allSettled([
          api.getStations(),
          api.getTelemetryHistory()
        ]);

        if (!isMounted) return;

        if (telemetryHistRes.status === 'fulfilled' && telemetryHistRes.value) {
          const vHist = Array.isArray(telemetryHistRes.value.voltageHistory)
            ? telemetryHistRes.value.voltageHistory.filter(v => typeof v === 'number' && Number.isFinite(v)).slice(-15)
            : [];
          const lHist = Array.isArray(telemetryHistRes.value.loadHistory)
            ? telemetryHistRes.value.loadHistory.filter(v => typeof v === 'number' && Number.isFinite(v)).slice(-15)
            : [];
          if (vHist.length > 0) setVoltageHistory(vHist);
          if (lHist.length > 0) setLoadHistory(lHist);
        }

        if (stationsRes.status === 'fulfilled' && Array.isArray(stationsRes.value) && stationsRes.value.length > 0) {
          setStations(stationsRes.value);
          setStationsLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
          setStationsSyncStatus('synced');
        } else if (stationsRes.status === 'rejected') {
          setStationsSyncStatus('offline');
        }
      } catch (err) {
        console.warn('Backend initial synchronization notice (running in local mode):', err?.message || err);
      }
    };

    loadInitialBackendData();
    return () => { isMounted = false; };
  }, []);

  // Hydrate private driver state and admin SCADA datasets strictly based on verified Firebase auth state
  useEffect(() => {
    if (auth.loading) return;
    let isMounted = true;

    const syncAuthenticatedDatasets = async () => {
      if (!auth.isAuthenticated || !auth.user?.uid || !firebaseAuth.currentUser) {
        setActiveSession(prev => (prev.isActive ? INACTIVE_SESSION_STATE : prev));
        setHistory([]);
        setEvQueue([]);
        setEvents([]);
        return;
      }

      const requests = [
        api.getActiveSession(),
        api.getSessionHistory()
      ];
      const includeAdminFeeds = auth.role === 'admin';
      if (includeAdminFeeds) {
        requests.push(api.getEvQueue(), api.getEvents());
      } else {
        setEvQueue([]);
        setEvents([]);
      }

      try {
        const [activeRes, historyRes, queueRes, eventsRes] = await Promise.allSettled(requests);
        if (!isMounted) return;

        const userActiveSess = activeRes.status === 'fulfilled' ? activeRes.value : null;
        if (historyRes.status === 'fulfilled' && Array.isArray(historyRes.value)) {
          setHistory(historyRes.value);
        }

        if (includeAdminFeeds) {
          if (queueRes?.status === 'fulfilled' && Array.isArray(queueRes.value)) {
            setEvQueue(queueRes.value.map(item => ({
              ...item,
              throttled: Boolean(item.throttled)
            })));
          }
          if (eventsRes?.status === 'fulfilled' && Array.isArray(eventsRes.value)) {
            setEvents(eventsRes.value);
            setEventsLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
            setEventsSyncStatus('synced');
          } else if (eventsRes?.status === 'rejected') {
            setEventsSyncStatus('offline');
          }
        }

        if (userActiveSess && userActiveSess.isActive) {
          const matchedStation = stationsRef.current.find(s => s.id === userActiveSess.stationId);
          const resolvedTariff = typeof matchedStation?.pricingPerKwh === 'number' && Number.isFinite(matchedStation.pricingPerKwh)
            ? matchedStation.pricingPerKwh
            : userActiveSess.pricingPerKwh ?? null;
          setActiveSession(prev => ({
            ...prev,
            ...userActiveSess,
            substationId: userActiveSess.substationId ?? matchedStation?.substationId ?? prev.substationId ?? null,
            maxVehiclePowerKw: userActiveSess.vehicleMaxKw ?? prev.maxVehiclePowerKw,
            portRatedKw: userActiveSess.portMaxKw ?? prev.portRatedKw,
            pricingPerKwh: resolvedTariff,
            isActive: true
          }));
        } else {
          setActiveSession(INACTIVE_SESSION_STATE);
        }
      } catch {
        // Keep current state cleanly if backend is momentarily unavailable
      }
    };

    syncAuthenticatedDatasets();
    return () => { isMounted = false; };
  }, [auth.loading, auth.isAuthenticated, auth.role, auth.user?.uid]);

  const refreshStations = useCallback(async () => {
    if (stationsRefreshInFlightRef.current) return { ok: false, skipped: true };
    stationsRefreshInFlightRef.current = true;
    setStationsRefreshing(true);
    try {
      const updatedStations = await api.getStations();
      if (Array.isArray(updatedStations) && updatedStations.length > 0) {
        setStations(updatedStations);
        setStationsLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        setStationsSyncStatus('synced');
        return { ok: true };
      }
      return { ok: false };
    } catch {
      setStationsSyncStatus('offline');
      return { ok: false, offline: true };
    } finally {
      stationsRefreshInFlightRef.current = false;
      setStationsRefreshing(false);
    }
  }, []);

  const refreshEvents = useCallback(async () => {
    if (!isAdminRef.current || !firebaseAuth.currentUser) {
      return { ok: false, skipped: true };
    }
    if (eventsRefreshInFlightRef.current) return { ok: false, skipped: true };
    eventsRefreshInFlightRef.current = true;
    setEventsRefreshing(true);
    try {
      const updatedEvents = await api.getEvents();
      if (Array.isArray(updatedEvents)) {
        setEvents(updatedEvents);
        setEventsLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        setEventsSyncStatus('synced');
        return { ok: true };
      }
      return { ok: false };
    } catch {
      setEventsSyncStatus('offline');
      return { ok: false, offline: true };
    } finally {
      eventsRefreshInFlightRef.current = false;
      setEventsRefreshing(false);
    }
  }, []);

  const refreshBackendTelemetry = useCallback(async () => {
    if (telemetryInFlightRef.current) return null;
    telemetryInFlightRef.current = true;
    const seq = ++telemetrySeqRef.current;

    try {
      let data = await api.getTelemetry();
      if (seq !== telemetrySeqRef.current) return null;

      if (data && !Array.isArray(data.substations)) {
        try {
          const feederData = await api.getFeederTelemetry();
          if (seq !== telemetrySeqRef.current) return null;
          data = {
            ...data,
            substations: Array.isArray(feederData?.substations) ? feederData.substations : [],
            electricalModel: data.electricalModel || feederData?.electricalModel || null
          };
        } catch {
          // keep primary payload even if feeder subcall fails
        }
      }

      if (!data) return null;

      const toFiniteOrNull = (v, decimals = null) => {
        if (typeof v !== 'number' || !Number.isFinite(v)) return null;
        return decimals !== null ? Number(v.toFixed(decimals)) : v;
      };

      const voltage = toFiniteOrNull(data.voltage, 1);
      const feederCurrentA = toFiniteOrNull(data.feederCurrentA ?? data.current, 2);
      const evCurrentA = toFiniteOrNull(data.evCurrentA, 2);
      const externalLoadA = toFiniteOrNull(data.externalLoadA, 2);
      const feederLimitA = toFiniteOrNull(data.feederLimitA, 1) ?? toFiniteOrNull(data.electricalModel?.feederLimitA, 1) ?? 400;
      const feederCapKw = toFiniteOrNull(data.feederCapKw ?? data.electricalModel?.feederCapKw, 2) ?? 256.95;
      const warningThresholdPct = toFiniteOrNull(data.warningThresholdPct ?? data.electricalModel?.warningThresholdPct, 1) ?? 80;
      const criticalThresholdPct = toFiniteOrNull(data.criticalThresholdPct ?? data.electricalModel?.criticalThresholdPct, 1) ?? 95;
      const utilizationPct = toFiniteOrNull(data.utilizationPct ?? data.transformerUtilization, 1);
      const headroomA = toFiniteOrNull(data.headroomA, 2);
      const headroomKw = toFiniteOrNull(data.headroomKw, 2);
      const overloadA = toFiniteOrNull(data.overloadA, 2) ?? 0;
      const temperature = toFiniteOrNull(data.temperature, 1);
      const frequency = toFiniteOrNull(data.frequency, 2);
      const aggregateDemandKw = toFiniteOrNull(data.aggregateDemandKw, 2);
      const aggregateAllocatedKw = toFiniteOrNull(data.aggregateAllocatedKw, 2);
      const aggregateDeliveredKw = toFiniteOrNull(data.aggregateDeliveredKw, 2);
      const substations = Array.isArray(data.substations) ? data.substations : [];
      const activeAllocations = Array.isArray(data.activeAllocations)
        ? data.activeAllocations
        : substations.flatMap(s => s.activeAllocations || []);
      const throttledSessions = Array.isArray(data.throttledSessions)
        ? data.throttledSessions
        : substations.flatMap(s => s.throttledSessions || []);

      const nextAction = data.action || 'NORMAL';
      const backendStress = Boolean(data.isStressSimulated);

      const nextTelemetry = {
        substationId: data.substationId ?? null,
        voltage,
        current: feederCurrentA,
        evCurrentA,
        externalLoadA,
        feederCurrentA,
        feederLimitA,
        feederCapKw,
        warningThresholdPct,
        criticalThresholdPct,
        headroomA,
        headroomKw,
        overloadA,
        aggregateDemandKw,
        aggregateAllocatedKw,
        aggregateDeliveredKw,
        temperature,
        action: nextAction,
        thresholdState: data.thresholdState ?? null,
        protectionActive: Boolean(data.protectionActive),
        protectionState: data.protectionState || 'NORMAL',
        transformerUtilization: utilizationPct,
        utilizationPct,
        frequency,
        substations,
        activeAllocations,
        throttledSessions,
        electricalModel: data.electricalModel || null,
        isStressSimulated: backendStress,
        demoMode: Boolean(data.demoMode),
        demoScenario: data.demoScenario || 'OFF',
        backendConnected: true,
        error: null
      };

      setTelemetry(nextTelemetry);
      setIsStressSimulated(backendStress);

      if (voltage !== null) {
        setVoltageHistory(prev => [...prev.slice(-14), voltage]);
      }
      if (feederCurrentA !== null) {
        setLoadHistory(prev => [...prev.slice(-14), feederCurrentA]);
      }

      // Sync active user charging session directly from backend allocation truth
      const { allocationMap, substationMap } = indexSubstationFeeders(nextTelemetry);
      setActiveSession(prev => {
        if (!prev.isActive || !prev.stationId || !prev.slotId) return prev;
        const alloc = allocationMap.get(`${prev.stationId}:${prev.slotId}`);
        if (!alloc) return prev;

        const nextStatus = alloc.status || prev.status;
        const nextDeliveredKw = typeof alloc.deliveredPowerKw === 'number' && Number.isFinite(alloc.deliveredPowerKw)
          ? alloc.deliveredPowerKw
          : prev.currentPowerKw;
        const nextAllocatedKw = typeof alloc.gridAllocatedKw === 'number' && Number.isFinite(alloc.gridAllocatedKw)
          ? alloc.gridAllocatedKw
          : prev.gridAllocatedKw;
        const nextPauseReason = alloc.pauseReason ?? null;
        const nextAllocationMode = alloc.allocationMode ?? prev.allocationMode ?? null;
        const nextLimitReason = alloc.limitReason ?? null;
        const subForStation = substationMap.get(`station:${prev.stationId}`);
        const nextSubstationId = subForStation?.substationId ?? prev.substationId ?? null;
        const nextFeederCapKw = alloc.feederCapKw ?? subForStation?.feederCapKw ?? prev.feederCapKw ?? null;

        if (
          prev.status === nextStatus &&
          prev.currentPowerKw === nextDeliveredKw &&
          prev.gridAllocatedKw === nextAllocatedKw &&
          prev.pauseReason === nextPauseReason &&
          prev.allocationMode === nextAllocationMode &&
          prev.limitReason === nextLimitReason &&
          prev.substationId === nextSubstationId
        ) {
          return prev;
        }

        return {
          ...prev,
          status: nextStatus,
          currentPowerKw: nextDeliveredKw,
          gridAllocatedKw: nextAllocatedKw,
          requestedPowerKw: alloc.requestedPowerKw ?? prev.requestedPowerKw,
          maxVehiclePowerKw: alloc.vehicleMaxKw ?? prev.maxVehiclePowerKw,
          portRatedKw: alloc.portMaxKw ?? prev.portRatedKw,
          minViablePowerKw: alloc.minViablePowerKw ?? prev.minViablePowerKw,
          pauseReason: nextPauseReason,
          allocationMode: nextAllocationMode,
          limitReason: nextLimitReason,
          substationId: nextSubstationId,
          feederCapKw: nextFeederCapKw
        };
      });

      // Refresh stations (always public), and admin-only queue/events strictly when admin
      const sig = `${backendStress}:${Boolean(data.demoMode)}:${data.demoScenario || 'OFF'}:${nextAction}:${activeAllocations.map(a => `${a.slotId}:${a.status}:${a.deliveredPowerKw}`).join('|')}`;
      if (lastBackendSigRef.current && lastBackendSigRef.current !== sig) {
        const includeAdmin = isAdminRef.current && Boolean(firebaseAuth.currentUser);
        const refreshes = [
          api.getStations(),
          ...(includeAdmin ? [api.getEvQueue(), api.getEvents()] : [])
        ];
        Promise.allSettled(refreshes).then(([sRes, qRes, eRes]) => {
          if (seq !== telemetrySeqRef.current) return;
          if (sRes.status === 'fulfilled' && Array.isArray(sRes.value) && sRes.value.length > 0) {
            setStations(sRes.value);
            setStationsLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
            setStationsSyncStatus('synced');
          }
          if (includeAdmin) {
            if (qRes?.status === 'fulfilled' && Array.isArray(qRes.value)) {
              setEvQueue(qRes.value.map(item => ({ ...item, throttled: Boolean(item.throttled) })));
            }
            if (eRes?.status === 'fulfilled' && Array.isArray(eRes.value)) {
              setEvents(eRes.value);
              setEventsLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
              setEventsSyncStatus('synced');
            }
          }
        });
      }
      lastBackendSigRef.current = sig;

      return nextTelemetry;
    } catch (err) {
      if (seq !== telemetrySeqRef.current) return null;
      // Never fabricate fake feeder currents when backend is disconnected
      setTelemetry(prev => ({
        ...prev,
        voltage: null,
        current: null,
        feederCurrentA: null,
        headroomA: null,
        overloadA: null,
        aggregateDemandKw: null,
        aggregateAllocatedKw: null,
        aggregateDeliveredKw: null,
        temperature: null,
        action: 'UNAVAILABLE',
        thresholdState: 'UNAVAILABLE',
        transformerUtilization: null,
        utilizationPct: null,
        frequency: null,
        substations: [],
        activeAllocations: [],
        throttledSessions: [],
        backendConnected: false,
        error: err?.message || 'Backend telemetry service unreachable'
      }));
      setStationsSyncStatus('offline');
      setEventsSyncStatus('offline');
      return null;
    } finally {
      telemetryInFlightRef.current = false;
    }
  }, []);

  // Single 3-second polling interval for backend telemetry & per-substation state
  useEffect(() => {
    refreshBackendTelemetry();
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        refreshBackendTelemetry();
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [refreshBackendTelemetry]);

  // Active grid protection state (distinct from normal high/full capacity utilization within configured feeder limit)
  const isCritical =
    Boolean(telemetry.isStressSimulated) ||
    Boolean(telemetry.protectionActive) ||
    telemetry.action === 'THROTTLE_POWER' ||
    telemetry.thresholdState === 'OVERLOAD' ||
    (Array.isArray(telemetry.throttledSessions) && telemetry.throttledSessions.length > 0);

  // Simulation tick for active session progress (pauses automatically if power allocation = 0 / PAUSED)
  useEffect(() => {
    if (
      !activeSession.isActive ||
      typeof activeSession.batteryPct !== 'number' ||
      typeof activeSession.targetPct !== 'number' ||
      activeSession.batteryPct >= activeSession.targetPct
    ) {
      return;
    }

    const buildActivePutPayload = (sess) => ({
      sessionId: sess.id || undefined,
      stationId: sess.stationId || undefined,
      slotId: sess.slotId || undefined,
      batteryPct: sess.batteryPct,
      energyDeliveredKwh: sess.energyDeliveredKwh,
      durationSeconds: sess.durationSeconds,
      costSoFar: typeof sess.costSoFar === 'number' ? sess.costSoFar : 0,
      estimatedMinutesRemaining: sess.estimatedMinutesRemaining ?? 0,
      status: sess.status
    });

    const timer = setInterval(() => {
      setActiveSession(prev => {
        if (!prev.isActive) return prev;
        if (prev.status === 'PAUSED') {
          return {
            ...prev,
            durationSeconds: (prev.durationSeconds || 0) + 1,
            estimatedMinutesRemaining: null
          };
        }

        const powerRate = typeof prev.currentPowerKw === 'number' && Number.isFinite(prev.currentPowerKw)
          ? prev.currentPowerKw
          : 0;
        const addedKwh = powerRate > 0 ? (powerRate / 3600) * 1.5 : 0; // accelerated demo rate
        const prevDelivered = typeof prev.energyDeliveredKwh === 'number' && Number.isFinite(prev.energyDeliveredKwh)
          ? prev.energyDeliveredKwh
          : 0;
        const newDelivered = Number((prevDelivered + addedKwh).toFixed(2));
        const newDuration = (prev.durationSeconds || 0) + 1;

        const pctIncrement = powerRate > 2.0 ? 0.2 : (powerRate > 0 ? 0.05 : 0);
        const newPct = Math.min(prev.targetPct, Number((prev.batteryPct + pctIncrement).toFixed(1)));

        const matchedStation = stations.find(s => s.id === prev.stationId);
        const tariff = typeof prev.pricingPerKwh === 'number' && Number.isFinite(prev.pricingPerKwh)
          ? prev.pricingPerKwh
          : (typeof matchedStation?.pricingPerKwh === 'number' && Number.isFinite(matchedStation.pricingPerKwh)
            ? matchedStation.pricingPerKwh
            : null);

        const newCost = tariff !== null
          ? Number((newDelivered * tariff).toFixed(2))
          : null;

        const remainingPct = Math.max(0, prev.targetPct - newPct);
        const hasBatteryCap = typeof prev.batteryCapacityKwh === 'number' && Number.isFinite(prev.batteryCapacityKwh) && prev.batteryCapacityKwh > 0;
        const estMinutes = powerRate > 0
          ? (hasBatteryCap
            ? Math.max(1, Math.round((((prev.batteryCapacityKwh * remainingPct) / 100) / powerRate) * 60))
            : Math.max(1, Math.round(remainingPct / (powerRate > 2 ? 0.8 : 0.1))))
          : null;

        if (newPct >= prev.targetPct) {
          addEvent(`Active charging completed for ${prev.vehicle} at ${prev.slotId} (${prev.targetPct}% target SoC reached)`, 'SUCCESS', 'EV Dispatcher');
          const completedSession = {
            ...prev,
            batteryPct: prev.targetPct,
            energyDeliveredKwh: newDelivered,
            durationSeconds: newDuration,
            costSoFar: newCost,
            status: 'COMPLETED',
            currentPowerKw: 0,
            gridAllocatedKw: 0,
            estimatedMinutesRemaining: 0
          };
          api.updateActiveSession(buildActivePutPayload(completedSession))
            .then(() => {
              refreshBackendTelemetry();
            })
            .catch(() => {});
          return completedSession;
        }

        const nextActive = {
          ...prev,
          batteryPct: newPct,
          energyDeliveredKwh: newDelivered,
          durationSeconds: newDuration,
          costSoFar: newCost,
          estimatedMinutesRemaining: estMinutes
        };

        if (newDuration % 5 === 0) {
          api.updateActiveSession(buildActivePutPayload(nextActive)).catch(() => {});
        }

        return nextActive;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [activeSession.isActive, activeSession.batteryPct, activeSession.targetPct, addEvent, stations, refreshBackendTelemetry]);

  // User Actions: Backend is sole source of truth for admission & feeder power allocation
  const startChargingSession = async (
    stationId,
    slotId,
    vehicleName = 'Tesla Model Y Dual Motor',
    priority = 'NORMAL',
    departureTime = '08:00 AM',
    sessionConfig = null
  ) => {
    // Explicit Guest Mode Strategy: guests can inspect stations/bays, never invent fake UIDs
    // or initiate persisted charging sessions without an authenticated Firebase account.
    if (!auth.isAuthenticated || !auth.user?.uid) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_REQUIRED',
        error: 'Please sign in with an authenticated EV Driver account before starting a charging session.'
      };
    }

    const profileSync = await ensureBackendUserProfile({
      uid: auth.user.uid,
      name: auth.user.name,
      email: auth.user.email
    });
    if (!profileSync.ok) {
      return {
        ok: false,
        status: profileSync.status,
        code: profileSync.code,
        error: profileSync.error
      };
    }

    const station = stations.find(s => s.id === stationId);
    if (!station) {
      return { ok: false, status: 404, error: 'Selected station was not found.' };
    }

    const selectedSlot = station.slots?.find(sl => sl.id === slotId) || null;
    if (selectedSlot && selectedSlot.status !== 'AVAILABLE') {
      return { ok: false, status: 409, error: `Bay ${slotId} is currently ${selectedSlot.status}.` };
    }

    const connectorLabel = selectedSlot?.connector || 'Unavailable';
    const compatibility = sessionConfig?.compatibility || null;
    const vehicleSpec = sessionConfig?.vehicle || null;
    const estimate = sessionConfig?.estimate || null;

    if (compatibility && compatibility.compatible === false) {
      return { ok: false, status: 400, error: compatibility.reason || 'Incompatible vehicle specification.' };
    }

    const startBatteryPct = typeof sessionConfig?.currentSoc === 'number' && Number.isFinite(sessionConfig.currentSoc)
      ? Math.min(100, Math.max(0, Number(sessionConfig.currentSoc)))
      : 52;
    const targetBatteryPct = typeof sessionConfig?.targetSoc === 'number' && Number.isFinite(sessionConfig.targetSoc)
      ? Math.min(100, Math.max(startBatteryPct + 1, Number(sessionConfig.targetSoc)))
      : 85;

    const requestedKw = typeof compatibility?.effectiveNominalKw === 'number' && Number.isFinite(compatibility.effectiveNominalKw)
      ? compatibility.effectiveNominalKw
      : (parseConnectorKw(selectedSlot?.connector)
        ?? (typeof station.maxPowerKw === 'number' && Number.isFinite(station.maxPowerKw) ? station.maxPowerKw : null));
    const vehicleMaxKw = typeof compatibility?.vehicleMaxKw === 'number' && Number.isFinite(compatibility.vehicleMaxKw)
      ? compatibility.vehicleMaxKw
      : null;
    const initialEstimatedMinutes = typeof estimate?.estimatedMinutes === 'number' && Number.isFinite(estimate.estimatedMinutes)
      ? estimate.estimatedMinutes
      : 45;

    try {
      const response = await api.startStationSession(stationId, slotId, {
        userUid: auth.user.uid,
        vehicleId: vehicleSpec?.id || null,
        vehicleName,
        isCustomVehicle: Boolean(vehicleSpec?.isCustom),
        specVerificationStatus: vehicleSpec?.verificationStatus || null,
        batteryCapacityKwh: vehicleSpec?.batteryCapacityKwh ?? null,
        startSocPct: startBatteryPct,
        targetPct: targetBatteryPct,
        vehicleMaxKw,
        requestedPowerKw: requestedKw,
        priority,
        departureTime,
        estimatedMinutesRemaining: initialEstimatedMinutes
      });

      const backendSess = response?.session || {};
      const tariff = typeof station.pricingPerKwh === 'number' && Number.isFinite(station.pricingPerKwh)
        ? station.pricingPerKwh
        : (typeof backendSess.pricingPerKwh === 'number' ? backendSess.pricingPerKwh : null);

      const newActiveSession = {
        id: backendSess.id || null,
        isActive: true,
        stationId: station.id,
        stationName: station.name,
        substationId: backendSess.substationId ?? station.substationId ?? response?.feeder?.substationId ?? null,
        slotId,
        vehicle: backendSess.vehicle || vehicleName,
        vehicleId: vehicleSpec?.id || backendSess.vehicleId || null,
        vehicleManufacturer: vehicleSpec?.manufacturer || null,
        vehicleModel: vehicleSpec?.model || null,
        vehicleVariant: vehicleSpec?.variant || null,
        batteryCapacityKwh: backendSess.batteryCapacityKwh ?? vehicleSpec?.batteryCapacityKwh ?? null,
        requestedPowerKw: backendSess.requestedPowerKw ?? requestedKw,
        maxVehiclePowerKw: backendSess.vehicleMaxKw ?? vehicleMaxKw,
        portRatedKw: backendSess.portMaxKw ?? compatibility?.portRatedKw ?? null,
        gridAllocatedKw: backendSess.gridAllocatedKw ?? response?.allocatedPowerKw ?? null,
        feederCapKw: backendSess.feederCapKw ?? response?.feeder?.feederCapKw ?? null,
        allocationMode: backendSess.allocationMode ?? null,
        limitReason: backendSess.limitReason ?? null,
        nominalPowerKw: backendSess.nominalPowerKw ?? requestedKw,
        currentPowerKw: backendSess.currentPowerKw ?? response?.allocatedPowerKw ?? 0,
        minViablePowerKw: backendSess.minViablePowerKw ?? null,
        pauseReason: backendSess.pauseReason ?? null,
        limitingFactor: compatibility?.limitingFactor || null,
        limitingExplanation: compatibility?.limitingExplanation || null,
        estimatedEnergyKwh: estimate?.energyRequiredKwh ?? null,
        estimatedCostInr: estimate?.estimatedCostInr ?? null,
        isCustomVehicle: Boolean(vehicleSpec?.isCustom),
        specVerificationStatus: backendSess.specVerificationStatus ?? vehicleSpec?.verificationStatus ?? null,
        batteryPct: backendSess.batteryPct ?? startBatteryPct,
        targetPct: backendSess.targetPct ?? targetBatteryPct,
        energyDeliveredKwh: backendSess.energyDeliveredKwh ?? 0,
        pricingPerKwh: tariff,
        priority: backendSess.priority || priority,
        departureTime: backendSess.departureTime || departureTime,
        durationSeconds: backendSess.durationSeconds ?? 0,
        startTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        connector: backendSess.connector || connectorLabel,
        estimatedMinutesRemaining: backendSess.estimatedMinutesRemaining ?? initialEstimatedMinutes,
        status: backendSess.status || 'CHARGING',
        costSoFar: backendSess.costSoFar ?? 0
      };

      setActiveSession(newActiveSession);
      setUserNavTab('session');
      setSelectedStationId(null);

      // Refresh authoritative stations, telemetry, and admin-only queue/events if admin
      const adminOnlyRefreshes = isAdminRef.current && firebaseAuth.currentUser
        ? [
            api.getEvQueue().then((qList) => {
              if (Array.isArray(qList)) setEvQueue(qList.map(i => ({ ...i, throttled: Boolean(i.throttled) })));
            }),
            refreshEvents()
          ]
        : [];
      await Promise.allSettled([
        refreshBackendTelemetry(),
        api.getStations().then((stList) => {
          if (Array.isArray(stList) && stList.length > 0) setStations(stList);
        }),
        ...adminOnlyRefreshes
      ]);

      return { ok: true, session: newActiveSession, feeder: response?.feeder || null };
    } catch (err) {
      const httpStatus = err?.response?.status || 503;
      const backendError =
        err?.response?.data?.error ||
        err?.message ||
        'Unable to reach backend Grid Load Management Engine.';
      const feederInfo = err?.response?.data?.feeder || null;

      // Refresh bay & feeder state without leaving fake active state
      Promise.allSettled([refreshBackendTelemetry(), refreshStations(), refreshEvents()]);

      return {
        ok: false,
        status: httpStatus,
        error: backendError,
        feeder: feederInfo
      };
    }
  };

  const stopChargingSession = async () => {
    if (!activeSession.isActive) return;

    const deliveredKwh = typeof activeSession.energyDeliveredKwh === 'number' && Number.isFinite(activeSession.energyDeliveredKwh)
      ? activeSession.energyDeliveredKwh
      : 0;
    const costLabel = typeof activeSession.costSoFar === 'number' && Number.isFinite(activeSession.costSoFar)
      ? `₹ ${activeSession.costSoFar.toFixed(2)}`
      : 'Tariff unavailable';
    const peakPowerLabel = typeof activeSession.nominalPowerKw === 'number' && Number.isFinite(activeSession.nominalPowerKw)
      ? `${activeSession.nominalPowerKw} kW`
      : 'Unavailable';

    const finalLocalStatus =
      activeSession.status === 'COMPLETED' ||
      (typeof activeSession.batteryPct === 'number' && typeof activeSession.targetPct === 'number' && activeSession.batteryPct >= activeSession.targetPct)
        ? 'COMPLETED'
        : 'STOPPED';

    const completedRecord = {
      id: `sess-${Math.floor(1000 + Math.random() * 9000)}`,
      date: 'Just now',
      stationId: activeSession.stationId,
      stationName: activeSession.stationName,
      bayId: activeSession.slotId,
      vehicle: activeSession.vehicle,
      energyDeliveredKwh: deliveredKwh,
      duration: `${Math.round((activeSession.durationSeconds || 0) / 60)} mins`,
      cost: costLabel,
      priorityTier: activeSession.priority,
      status: finalLocalStatus,
      peakPower: peakPowerLabel
    };

    const prevStationId = activeSession.stationId;
    const prevSlotId = activeSession.slotId;
    const prevSessId = activeSession.id;

    setActiveSession(prev => ({
      ...prev,
      isActive: false,
      currentPowerKw: 0,
      gridAllocatedKw: 0,
      status: finalLocalStatus
    }));

    try {
      let stopResponse = null;
      if (prevStationId && prevSlotId) {
        stopResponse = await api.stopStationSession(prevStationId, prevSlotId, { status: finalLocalStatus });
      }
      await api.addSessionHistory({
        ...completedRecord,
        status: stopResponse?.sessionStatus || finalLocalStatus
      });
      await api.updateActiveSession({
        sessionId: prevSessId || undefined,
        stationId: prevStationId || undefined,
        slotId: prevSlotId || undefined,
        batteryPct: activeSession.batteryPct,
        energyDeliveredKwh: deliveredKwh,
        durationSeconds: activeSession.durationSeconds || 0,
        costSoFar: typeof activeSession.costSoFar === 'number' ? activeSession.costSoFar : 0,
        estimatedMinutesRemaining: 0,
        status: stopResponse?.sessionStatus || finalLocalStatus
      });

      const [stRes, histRes, queueRes] = await Promise.allSettled([
        api.getStations(),
        api.getSessionHistory(),
        ...(isAdminRef.current && firebaseAuth.currentUser ? [api.getEvQueue()] : [])
      ]);
      if (stRes.status === 'fulfilled' && Array.isArray(stRes.value) && stRes.value.length > 0) setStations(stRes.value);
      if (histRes.status === 'fulfilled' && Array.isArray(histRes.value)) setHistory(histRes.value);
      if (queueRes?.status === 'fulfilled' && Array.isArray(queueRes.value)) {
        setEvQueue(queueRes.value.map(i => ({ ...i, throttled: Boolean(i.throttled) })));
      }
      await Promise.allSettled([
        refreshBackendTelemetry(),
        ...(isAdminRef.current && firebaseAuth.currentUser ? [refreshEvents()] : [])
      ]);
    } catch (e) {
      setControlError(e?.response?.data?.error || e?.message || 'Failed to synchronize session stop with backend.');
    }
  };

  // Firebase Auth state listener to persist and restore session across page refreshes
  // Role authority is strictly resolved from PostgreSQL via ensureBackendUserProfile (never from RTDB or client claims)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (firebaseUser) => {
      if (firebaseUser) {
        const fallbackName = firebaseUser.displayName || (firebaseUser.email ? firebaseUser.email.split('@')[0] : 'EV Driver');
        const syncResult = await ensureBackendUserProfile({
          uid: firebaseUser.uid,
          name: fallbackName,
          email: firebaseUser.email
        });

        const pgProfile = syncResult.ok ? syncResult.profile : null;
        const role = pgProfile?.role === 'admin' ? 'admin' : 'user';
        const name = pgProfile?.name || fallbackName;
        const email = pgProfile?.email || firebaseUser.email;
        const createdAt = pgProfile?.createdAt || null;

        setAuth({
          isAuthenticated: true,
          isGuest: false,
          role,
          profileSynced: syncResult.ok,
          profileSyncError: syncResult.ok ? null : syncResult.error,
          user: {
            uid: firebaseUser.uid,
            name,
            email,
            role,
            createdAt,
            vehicle: role === 'user' ? 'Tesla Model Y Dual Motor' : 'SCADA Admin Node',
            plate: role === 'user' ? (pgProfile?.plate || pgProfile?.licensePlate || null) : 'SYS-ADMIN-01'
          },
          loading: false
        });

        if (role === 'admin') {
          setAdminViewMode('admin');
        }
      } else {
        // Unauthenticated visitor => GUEST (no backend user row created, clear private state)
        setActiveSession(INACTIVE_SESSION_STATE);
        setHistory([]);
        setEvQueue([]);
        setEvents([]);
        setAuth({
          isAuthenticated: false,
          isGuest: true,
          role: 'guest',
          profileSynced: false,
          profileSyncError: null,
          user: {
            uid: null,
            name: 'Guest Explorer',
            role: 'guest'
          },
          loading: false
        });
      }
    });

    return () => unsubscribe();
  }, [ensureBackendUserProfile]);

  // Firebase Auth: Sign in with email and password (PostgreSQL role is authoritative)
  const loginWithFirebase = async (email, password) => {
    const userCredential = await signInWithEmailAndPassword(firebaseAuth, email, password);
    const firebaseUser = userCredential.user;
    const uid = firebaseUser.uid;
    const fallbackName = firebaseUser.displayName || (firebaseUser.email ? firebaseUser.email.split('@')[0] : 'EV Driver');

    const syncResult = await ensureBackendUserProfile({
      uid,
      name: fallbackName,
      email: firebaseUser.email
    });

    const pgProfile = syncResult.ok ? syncResult.profile : null;
    const role = pgProfile?.role === 'admin' ? 'admin' : 'user';
    const name = pgProfile?.name || fallbackName;
    const userEmail = pgProfile?.email || firebaseUser.email;
    const createdAt = pgProfile?.createdAt || null;

    const loggedInUser = {
      uid,
      name,
      email: userEmail,
      role,
      createdAt,
      vehicle: role === 'user' ? 'Tesla Model Y Dual Motor' : 'SCADA Admin Node',
      plate: role === 'user' ? (pgProfile?.plate || pgProfile?.licensePlate || null) : 'SYS-ADMIN-01'
    };

    setAuth({
      isAuthenticated: true,
      isGuest: false,
      role,
      profileSynced: syncResult.ok,
      profileSyncError: syncResult.ok ? null : syncResult.error,
      user: loggedInUser,
      loading: false
    });

    if (role === 'admin') {
      setAdminViewMode('admin');
    } else {
      setUserNavTab('overview');
    }

    addEvent(`User signed in: ${name} (${firebaseUser.email})`, 'INFO', 'Auth Service');
    if (!syncResult.ok) {
      console.warn('Backend user profile sync warning on login:', syncResult.error);
    }
    return loggedInUser;
  };

  // Firebase Auth: Register new user (Strictly role: "user")
  const registerWithFirebase = async (email, password, name) => {
    const userCredential = await createUserWithEmailAndPassword(firebaseAuth, email, password);
    const firebaseUser = userCredential.user;
    const uid = firebaseUser.uid;

    const trimmedName = name?.trim() || 'EV Driver';

    // Strictly role: "user". There is no option to create admin on public registration.
    // Firebase RTDB blocks client writes to /users/{uid} by security rule; profiles are stored in PostgreSQL
    // via ensureBackendUserProfile while Firebase RTDB remains read-only for console-provisioned admin roles.
    const createdAt = new Date().toISOString();

    try {
      await updateProfile(firebaseUser, { displayName: trimmedName });
    } catch (e) {
      console.warn('Could not update Firebase profile displayName:', e);
    }

    const newUser = {
      uid,
      name: trimmedName,
      email: firebaseUser.email,
      role: 'user',
      createdAt,
      vehicle: 'Tesla Model Y Dual Motor',
      plate: null
    };

    const syncResult = await ensureBackendUserProfile({
      uid,
      name: trimmedName,
      email: firebaseUser.email
    });

    setAuth({
      isAuthenticated: true,
      isGuest: false,
      role: 'user',
      profileSynced: syncResult.ok,
      profileSyncError: syncResult.ok ? null : syncResult.error,
      user: newUser,
      loading: false
    });

    setUserNavTab('overview');

    addEvent(`New user registered: ${trimmedName} (${firebaseUser.email})`, 'SUCCESS', 'Auth Service');
    if (!syncResult.ok) {
      addEvent(`Backend user profile sync warning: ${syncResult.error}`, 'WARNING', 'Auth Service');
    }
    return newUser;
  };

  // Continue as Guest (Unauthenticated exploration of station locations & live availability)
  const continueAsGuest = async () => {
    if (firebaseAuth.currentUser) {
      try {
        await signOut(firebaseAuth);
      } catch (err) {
        console.warn('Error signing out of Firebase on guest switch:', err);
      }
    }
    const guestUser = {
      uid: null,
      name: 'Guest Explorer',
      role: 'guest'
    };
    setAuth({
      isAuthenticated: false,
      isGuest: true,
      role: 'guest',
      profileSynced: false,
      profileSyncError: null,
      user: guestUser,
      loading: false
    });
    setActiveSession(INACTIVE_SESSION_STATE);
    setHistory([]);
    setEvQueue([]);
    setEvents([]);
    setControlError(null);
    setUserNavTab('stations');
  };

  // Sign out from Firebase Auth
  const logout = useCallback(async () => {
    if (firebaseAuth.currentUser) {
      try {
        await signOut(firebaseAuth);
      } catch (err) {
        console.error('Error signing out of Firebase:', err);
      }
    }
    setActiveSession(INACTIVE_SESSION_STATE);
    setHistory([]);
    setEvQueue([]);
    setEvents([]);
    setControlError(null);
    setAuth({
      isAuthenticated: false,
      isGuest: true,
      role: 'guest',
      profileSynced: false,
      profileSyncError: null,
      user: {
        uid: null,
        name: 'Guest Explorer',
        role: 'guest'
      },
      loading: false
    });
    setUserNavTab('stations');
    setAdminViewMode('admin');
  }, []);

  // Wire global API 401/403 handler consistently (clears stale auth state on unrecoverable 401)
  useEffect(() => {
    setApiAuthErrorHandler(({ status, message }) => {
      if (status === 401 && authRef.current?.isAuthenticated) {
        logout();
        setControlError(message || 'Session expired or unauthorized. Please sign in again.');
      } else if (status === 403 && authRef.current?.isAuthenticated) {
        setControlError(message || 'You do not have permission for this action.');
      }
    });
    return () => setApiAuthErrorHandler(null);
  }, [logout]);

  // View switcher for Admins (allows verified admin to toggle between SCADA Admin view and Driver view)
  const switchRole = (newRole) => {
    if (auth.isAuthenticated && auth.role === 'admin') {
      const mode = newRole === 'user' ? 'user' : 'admin';
      setAdminViewMode(mode);
      if (mode === 'user') {
        setUserNavTab('overview');
      }
    } else {
      console.warn('Security alert: Unauthorized role switch attempt. Only verified administrators can toggle views.');
    }
  };

  // Toggle grid overload simulation (ADMIN-ONLY) — uses backend Grid Load Management Engine cleanly
  const toggleGridStress = async () => {
    if (!auth.isAuthenticated || auth.role !== 'admin') {
      console.warn('Security alert: Unauthorized grid stress simulation attempted by non-admin.');
      return { ok: false, error: 'Admin authorization required' };
    }
    setControlError(null);
    const nextStress = !isStressSimulated;

    try {
      const res = await api.toggleStress(nextStress);
      setIsStressSimulated(Boolean(res?.isStressSimulated));

      await Promise.allSettled([
        refreshBackendTelemetry(),
        api.getEvQueue().then(q => {
          if (Array.isArray(q)) setEvQueue(q.map(i => ({ ...i, throttled: Boolean(i.throttled) })));
        }),
        refreshStations(),
        refreshEvents(),
        api.getActiveSession().then(sess => {
          if (sess && sess.isActive) {
            setActiveSession(prev => ({ ...prev, ...sess, isActive: true }));
          }
        })
      ]);
      return { ok: true, isStressSimulated: Boolean(res?.isStressSimulated) };
    } catch (e) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to update grid stress simulation on backend.';
      setControlError(msg);
      return { ok: false, error: msg };
    }
  };

  // Switch controlled Demo Simulation scenario (ADMIN-ONLY: 'OFF' | 'NORMAL' | 'PEAK')
  const switchDemoScenario = async (scenario) => {
    if (!auth.isAuthenticated || auth.role !== 'admin') {
      console.warn('Security alert: Unauthorized demo mode change attempted by non-admin.');
      return { ok: false, error: 'Admin authorization required' };
    }
    setControlError(null);
    try {
      const res = await api.setDemoScenario(scenario);
      await Promise.allSettled([
        refreshBackendTelemetry(),
        api.getEvQueue().then(q => {
          if (Array.isArray(q)) setEvQueue(q.map(i => ({ ...i, throttled: Boolean(i.throttled) })));
        }),
        refreshStations(),
        refreshEvents()
      ]);
      return { ok: true, demoMode: Boolean(res?.demoMode), demoScenario: res?.demoScenario || scenario };
    } catch (e) {
      const msg = e?.response?.data?.error || e?.message || 'Failed to switch demo simulation scenario.';
      setControlError(msg);
      return { ok: false, error: msg };
    }
  };

  // Manual queue throttle/restore wired directly to backend feeder enforcement
  const throttleQueueItem = async (queueId, action) => {
    if (!auth.isAuthenticated || auth.role !== 'admin') {
      return { ok: false, error: 'Admin authorization required' };
    }
    setControlError(null);
    try {
      const res = await api.throttleQueueItem(queueId, action);
      await Promise.allSettled([
        refreshBackendTelemetry(),
        api.getEvQueue().then(q => {
          if (Array.isArray(q)) setEvQueue(q.map(i => ({ ...i, throttled: Boolean(i.throttled) })));
        }),
        refreshStations(),
        refreshEvents()
      ]);
      return { ok: true, data: res };
    } catch (e) {
      const msg = e?.response?.data?.error || e?.message || `Failed to ${String(action).toLowerCase()} queue item ${queueId}.`;
      setControlError(msg);
      return { ok: false, error: msg };
    }
  };

  const value = {
    auth,
    ensureBackendUserProfile,
    loginWithFirebase,
    registerWithFirebase,
    continueAsGuest,
    logout,
    switchRole,
    adminViewMode,
    setAdminViewMode,
    userNavTab,
    setUserNavTab,
    adminNavTab,
    setAdminNavTab,
    telemetry,
    refreshBackendTelemetry,
    voltageHistory,
    loadHistory,
    isCritical,
    isStressSimulated,
    toggleGridStress,
    switchDemoScenario,
    throttleQueueItem,
    controlError,
    clearControlError,
    stations,
    refreshStations,
    stationsRefreshing,
    stationsLastUpdated,
    stationsSyncStatus,
    evQueue,
    history,
    events,
    refreshEvents,
    eventsRefreshing,
    eventsLastUpdated,
    eventsSyncStatus,
    activeSession,
    startChargingSession,
    stopChargingSession,
    selectedStationId,
    setSelectedStationId,
    addEvent,
    theme,
    setTheme,
    toggleTheme,
    // Role convenience flags
    isAdmin: auth.isAuthenticated && auth.role === 'admin',
    isUser: auth.isAuthenticated && auth.role === 'user',
    isGuest: !auth.isAuthenticated || auth.role === 'guest'
  };

  if (typeof window !== 'undefined' && import.meta.env.DEV) {
    window.__VOLTGRID_TEST_HOOKS__ = {
      setAuth,
      ensureBackendUserProfile,
      setAdminViewMode,
      setAdminNavTab,
      setUserNavTab,
      setSelectedStationId,
      setIsStressSimulated,
      startChargingSession,
      stopChargingSession,
      theme,
      setTheme,
      toggleTheme
    };
  }

  return (
    <GridAppContext.Provider value={value}>
      {children}
    </GridAppContext.Provider>
  );
}

export function useGridApp() {
  const context = useContext(GridAppContext);
  if (!context) {
    throw new Error('useGridApp must be used within a GridAppProvider');
  }
  return context;
}
