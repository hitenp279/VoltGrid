import axios from 'axios';
import { auth as firebaseAuth } from '../firebase/firebaseConfig';

// Base API URL: Use explicit VITE_API_URL, same-origin /api in production builds, or dev localhost fallback
export const API_BASE =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? '/api' : 'http://127.0.0.1:8000/api');

const apiClient = axios.create({
  baseURL: API_BASE,
  timeout: 4500,
  headers: {
    'Content-Type': 'application/json',
  },
});

let authErrorHandler = null;

export function setApiAuthErrorHandler(handler) {
  authErrorHandler = typeof handler === 'function' ? handler : null;
}

// Attach verified Firebase ID token dynamically for signed-in users; never send stale tokens when logged out
apiClient.interceptors.request.use(async (reqConfig) => {
  const nextConfig = reqConfig;
  nextConfig.headers = nextConfig.headers || {};

  const currentUser = firebaseAuth.currentUser;
  if (currentUser) {
    try {
      const token = await currentUser.getIdToken();
      if (token) {
        nextConfig.headers.Authorization = `Bearer ${token}`;
      } else {
        delete nextConfig.headers.Authorization;
      }
    } catch {
      delete nextConfig.headers.Authorization;
    }
  } else {
    delete nextConfig.headers.Authorization;
  }

  return nextConfig;
});

// Handle 401 (safe single token refresh retry, then auth rejection callback) and 403 consistently
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status;
    const originalRequest = error?.config;

    if (status === 401 && originalRequest && !originalRequest._retriedAuth) {
      const currentUser = firebaseAuth.currentUser;
      if (currentUser) {
        originalRequest._retriedAuth = true;
        try {
          const freshToken = await currentUser.getIdToken(true);
          if (freshToken) {
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers.Authorization = `Bearer ${freshToken}`;
            return apiClient(originalRequest);
          }
        } catch {
          // Fall through to consistent auth error notification below
        }
      }

      if (authErrorHandler) {
        authErrorHandler({
          status: 401,
          code: error?.response?.data?.code || 'AUTH_UNAUTHORIZED',
          message: error?.response?.data?.error || 'Authentication failed or expired. Please sign in again.'
        });
      }
    } else if (status === 403 && authErrorHandler) {
      authErrorHandler({
        status: 403,
        code: error?.response?.data?.code || 'AUTH_FORBIDDEN',
        message: error?.response?.data?.error || 'You do not have permission to perform this action.'
      });
    }

    return Promise.reject(error);
  }
);

export const api = {
  // 1. Health Check
  checkHealth: async () => {
    const res = await axios.get(`${API_BASE.replace(/\/api\/?$/, '')}/`, { timeout: 2500 });
    return res.data;
  },

  // 2. SCADA Telemetry & Per-Substation Feeders
  getTelemetry: async (substationId = null) => {
    const params = substationId ? { substationId } : undefined;
    const res = await apiClient.get('/telemetry', { params });
    return res.data;
  },
  getFeederTelemetry: async () => {
    const res = await apiClient.get('/telemetry/feeders');
    return res.data;
  },
  getTelemetryHistory: async () => {
    const res = await apiClient.get('/telemetry/history');
    return res.data;
  },
  toggleStress: async (enabled) => {
    const res = await apiClient.post('/telemetry/stress', { enabled });
    return res.data;
  },
  setDemoScenario: async (scenario) => {
    const res = await apiClient.post('/telemetry/demo', { scenario });
    return res.data;
  },

  // 3. Charging Stations & Slots
  getStations: async () => {
    const res = await apiClient.get('/stations');
    return res.data;
  },
  getStation: async (id) => {
    const res = await apiClient.get(`/stations/${id}`);
    return res.data;
  },
  startStationSession: async (stationId, slotId, sessionData) => {
    const res = await apiClient.post(`/stations/${stationId}/slots/${slotId}/session`, sessionData);
    return res.data;
  },
  stopStationSession: async (stationId, slotId, payload = {}) => {
    const res = await apiClient.post(`/stations/${stationId}/slots/${slotId}/stop`, payload);
    return res.data;
  },

  // 4. EV Priority Queue
  getEvQueue: async () => {
    const res = await apiClient.get('/ev-queue');
    return res.data;
  },
  throttleQueueItem: async (queueId, action) => {
    const res = await apiClient.post('/ev-queue/throttle', { queueId, action });
    return res.data;
  },

  // 5. Sessions & History
  getSessionHistory: async () => {
    const res = await apiClient.get('/sessions/history');
    return res.data;
  },
  addSessionHistory: async (record) => {
    const res = await apiClient.post('/sessions/history', record);
    return res.data;
  },
  getActiveSession: async (params = undefined) => {
    const res = await apiClient.get('/sessions/active', { params });
    return res.data;
  },
  updateActiveSession: async (sessionState) => {
    const res = await apiClient.put('/sessions/active', sessionState);
    return res.data;
  },

  // 6. System Events Log
  getEvents: async () => {
    const res = await apiClient.get('/events');
    return res.data;
  },
  addEvent: async (eventData) => {
    const res = await apiClient.post('/events', eventData);
    return res.data;
  },

  // 7. Users Profile
  getOwnProfile: async () => {
    const res = await apiClient.get('/users/me');
    return res.data;
  },
  getUserProfile: async (uid) => {
    const res = await apiClient.get(`/users/profile/${uid}`);
    return res.data;
  },
  upsertUserProfile: async (userData) => {
    const res = await apiClient.post('/users/profile', userData);
    return res.data;
  },

  // 8. Stage 4 Admin ML Forecasting (Advisory-Only)
  getMlForecast: async () => {
    const res = await apiClient.get('/ml/forecast');
    return res.data;
  },
};

export default api;
