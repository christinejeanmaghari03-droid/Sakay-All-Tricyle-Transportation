import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Loading from '../components/Loading';
import Notifications from '../components/Notifications';
import ServiceBadge from '../components/ServiceBadge';
import MapView from '../components/MapView';
import DrivingHistory from './DrivingHistory';
import { formatRideDate, pesos, shortId, statusClass } from '../components/format';

const NEXT_STEP = {
  Accepted: ['Arriving', 'Mark as arriving', 'bi-geo'],
  Arriving: ['Picked Up', 'Passenger picked up', 'bi-person-check'],
  'Picked Up': ['In Transit', 'Start trip', 'bi-sign-turn-right'],
  'In Transit': ['Completed', 'Complete ride', 'bi-flag'],
};
const STEPS = ['Accepted', 'Arriving', 'Picked Up', 'In Transit', 'Completed'];

const pageTitles = {
  driver: ['Driver dashboard', 'Your requests, current ride and earnings.'],
  requests: ['Ride requests', 'Accept or decline rides assigned to you.'],
  current: ['Current ride', 'Update the ride as you go.'],
  history: ['Driving history', 'Every completed and cancelled ride.'],
  earnings: ['Earnings', 'Gross fares from completed rides.'],
  notifications: ['Notifications', 'Updates about your rides and account.'],
};

// Vehicle types a driver can have, with the icon shown for each.
const VEHICLE_ICONS = {
  Tricycle: 'bi-truck-front',
  Jeep: 'bi-truck-front',
  Bus: 'bi-bus-front',
};
const DEFAULT_VEHICLE_ICON = 'bi-truck-front';

// Returns 'Tricycle', 'Jeep' or 'Bus' when the profile carries a known vehicle type, otherwise ''.
function getVehicleType(profile) {
  const raw = String(profile?.vehicleType ?? profile?.vehicle_type ?? '').trim().toLowerCase();
  return Object.keys(VEHICLE_ICONS).find((type) => type.toLowerCase() === raw) || '';
}

const LOCATION_SEND_MS = 10000; // how often a moving driver's position is sent to the server

const STATUS_OPTIONS = [
  ['Offline', 'bi-moon', 'Not working'],
  ['Online', 'bi-wifi', 'Signed in, not taking rides'],
  ['Available', 'bi-check-circle', 'Ready for ride requests'],
];

function DriverDashboard({ apiRequest, user }) {
  const navigate = useNavigate();
  const [activePage, setActivePage] = useState('driver');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [overview, setOverview] = useState(null);
  const [history, setHistory] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [busy, setBusy] = useState('');
  const [myLocation, setMyLocation] = useState(null);
  const [locationState, setLocationState] = useState('idle'); // idle | waiting | on | denied | unavailable
  const lastSentRef = useRef(0);

  const loadData = useCallback(
    async (showLoader = true) => {
      if (showLoader) setLoading(true);
      try {
        const [o, h, n] = await Promise.all([
          apiRequest('/driver/overview'),
          apiRequest('/driver/history'),
          apiRequest('/notifications'),
        ]);
        setOverview(o);
        setHistory(h);
        setNotifications(n);
      } catch (requestError) {
        setError(requestError.message || 'Unable to load data. Make sure ngilo-api is running.');
      } finally {
        setLoading(false);
      }
    },
    [apiRequest],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Check for new requests every 10 seconds.
  useEffect(() => {
    const timer = setInterval(() => loadData(false), 10000);
    return () => clearInterval(timer);
  }, [loadData]);

  const act = async (key, work, message) => {
    setBusy(key);
    setError('');
    try {
      await work();
      await loadData(false);
      if (message) setNotice(message);
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    } finally {
      setBusy('');
    }
  };

  const setStatus = (status) =>
    act('status', () => apiRequest('/driver/status', { method: 'PATCH', body: { status } }), `You are now ${status}.`);
  const accept = (request) =>
    act(
      `accept-${request.segmentId}`,
      () => apiRequest(`/driver/segments/${request.segmentId}/accept`, { method: 'POST' }),
      'Ride accepted. Head to the pickup point.',
    ).then((ok) => ok && setActivePage('current'));
  const decline = (request) => {
    if (!window.confirm('Decline this ride? It will be offered to another driver.')) return;
    act(
      `decline-${request.segmentId}`,
      () => apiRequest(`/driver/segments/${request.segmentId}/decline`, { method: 'POST' }),
      'Ride declined.',
    );
  };
  const advance = (ride) => {
    // Completed, cancelled or unknown statuses have no next step.
    const nextStep = NEXT_STEP[ride?.status];
    if (!nextStep) return;
    const [next] = nextStep;
    if (next === 'Completed' && !window.confirm('Mark this ride as completed?')) return;
    act(
      'advance',
      () => apiRequest(`/driver/segments/${ride.segmentId}/status`, { method: 'PATCH', body: { status: next } }),
      next === 'Completed' ? 'Ride completed. Nice work!' : `Status updated to ${next}.`,
    );
  };

  const handleNavigate = (page) => {
    if (page === 'profile') {
      navigate('/profile');
      return;
    }
    setActivePage(page);
    setSidebarOpen(false);
    setNotice('');
    setError('');
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/logout', { method: 'POST' });
    } catch {
      /* offline: still sign out locally */
    }
    localStorage.removeItem('user');
    navigate('/login');
  };

  const handleRead = async (id) => {
    try {
      await apiRequest(`/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications((items) => items.map((item) => (item.id === id ? { ...item, is_read: 1 } : item)));
    } catch (requestError) {
      setError(requestError.message);
    }
  };
  const handleReadAll = async () => {
    try {
      await apiRequest('/notifications/read-all', { method: 'PATCH' });
      setNotifications((items) => items.map((item) => ({ ...item, is_read: 1 })));
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const [pageTitle, pageSubtitle] = pageTitles[activePage] || pageTitles.driver;
  const status = overview?.status || 'Offline';
  const profile = overview?.profile || user || {};
  const vehicleType = getVehicleType(profile);
  const vehicleIcon = VEHICLE_ICONS[vehicleType] || DEFAULT_VEHICLE_ICON;

  // Real location sharing with the browser Geolocation API while the driver is not Offline.
  // Passengers only see it while this driver is actively on their ride (checked by the server).
  const sharing = Boolean(overview) && status !== 'Offline';
  useEffect(() => {
    if (!sharing) {
      setMyLocation(null);
      setLocationState('idle');
      return undefined;
    }
    if (!navigator.geolocation) {
      setLocationState('unavailable');
      return undefined;
    }
    setLocationState('waiting');
    lastSentRef.current = 0;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy, heading } = position.coords;
        const point = {
          location: { lat: latitude, lng: longitude },
          accuracy,
          heading: Number.isFinite(heading) ? heading : null,
        };
        setMyLocation(point);
        setLocationState('on');
        const now = Date.now();
        if (now - lastSentRef.current >= LOCATION_SEND_MS) {
          lastSentRef.current = now;
          apiRequest('/driver/location', {
            method: 'PUT',
            body: { lat: latitude, lng: longitude, accuracy, heading: point.heading },
          }).catch(() => {
            /* next update retries */
          });
        }
      },
      (geoError) => setLocationState(geoError.code === 1 ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [sharing, apiRequest]);

  const locationNote = {
    idle: ['off', 'bi-geo', 'Location sharing is off while you are Offline.'],
    waiting: ['', 'bi-hourglass-split', 'Waiting for your location… allow location access when the browser asks.'],
    on: ['on', 'bi-broadcast', status === 'Available'
        ? 'Sharing your real location. Passengers booking in your service area can see where you are while you are Available.'
        : 'Sharing your real location. Passengers see it only during their active ride with you.'],
    denied: [
      'off',
      'bi-geo-alt',
      'Location permission is blocked. Allow it in your browser settings so passengers can see you.',
    ],
    unavailable: ['off', 'bi-exclamation-triangle', 'Your location is unavailable right now. Check GPS or Wi-Fi.'],
  }[locationState];

  const statusPanel = () => (
    <section className="content-card driver-status-card">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">DRIVER STATUS</span>
          <h2>{status === 'Driving' ? 'Currently driving' : status}</h2>
        </div>
      </div>
      {status === 'Driving' ? (
        <p className="text-muted mb-0">
          <i className={`bi ${vehicleIcon}`} /> You have a ride in progress. Your status changes back to Available when
          you finish or decline it.
        </p>
      ) : (
        <div className="status-toggle" role="group" aria-label="Set your status">
          {STATUS_OPTIONS.map(([value, icon, hint]) => (
            <button
              key={value}
              type="button"
              className={status === value ? 'active' : ''}
              disabled={busy === 'status'}
              onClick={() => setStatus(value)}
            >
              <i className={`bi ${icon}`} />
              <strong>{value}</strong>
              <small>{hint}</small>
            </button>
          ))}
        </div>
      )}
      <p className={`location-share ${locationNote[0]}`}>
        <i className={`bi ${locationNote[1]}`} /> {locationNote[2]}
      </p>
    </section>
  );

  const requestList = () => {
    const requests = overview?.requests || [];
    if (!requests.length) {
      return (
        <div className="empty-state">
          <span className="empty-icon">
            <i className="bi bi-inbox" />
          </span>
          <h3>No ride requests</h3>
          <p>
            {status === 'Available'
              ? 'New requests for your service will show up here.'
              : 'Set your status to Available to receive requests.'}
          </p>
        </div>
      );
    }
    return (
      <div className="request-cards">
        {requests.map((r) => (
          <article className="driver-request" key={r.segmentId}>
            <div className="d-flex justify-content-between align-items-start gap-2">
              <div>
                <span className="eyebrow">RIDE #{shortId(r.rideId)}</span>
                <h3>
                  {r.from} <i className="bi bi-arrow-right" /> {r.to}
                </h3>
                <p className="mb-1">
                  <i className="bi bi-person" /> {r.passengerName}
                </p>
                {r.finalDestination !== r.to && (
                  <small className="text-muted">Passenger continues to {r.finalDestination}</small>
                )}
              </div>
              <ServiceBadge name={r.serviceName} color={r.serviceColor} small />
            </div>
            <dl className="driver-fare">
              <div>
                <dt>Fare per head</dt>
                <dd>{pesos(r.farePerHead)}</dd>
              </div>
              <div>
                <dt>Passengers</dt>
                <dd>{r.passengers}</dd>
              </div>
              <div>
                <dt>Total fare</dt>
                <dd>{pesos(r.totalFare)}</dd>
              </div>
            </dl>
            <div className="ride-actions">
              <button className="btn btn-navy" type="button" disabled={Boolean(busy)} onClick={() => accept(r)}>
                <i className="bi bi-check2" /> Accept ride
              </button>
              <button
                className="btn btn-outline-danger"
                type="button"
                disabled={Boolean(busy)}
                onClick={() => decline(r)}
              >
                <i className="bi bi-x" /> Decline
              </button>
            </div>
          </article>
        ))}
      </div>
    );
  };

  const currentRide = (withMap = false) => {
    const ride = overview?.current;
    if (!ride) {
      return (
        <div className="empty-state">
          <span className="empty-icon">
            <i className="bi bi-geo-alt" />
          </span>
          <h3>No current ride</h3>
          <p>Accept a ride request to start.</p>
        </div>
      );
    }
    const step = STEPS.indexOf(ride.status);
    // No next step once the ride is completed, cancelled or has an unknown status.
    const nextStep = NEXT_STEP[ride.status];
    return (
      <article className="ride-status-card">
        <div className="ride-card-top">
          <div>
            <span className="eyebrow">RIDE #{shortId(ride.rideId)}</span>
            <h3>
              {ride.from} <i className="bi bi-arrow-right" /> {ride.to}
            </h3>
            <p>
              <i className="bi bi-person" /> {ride.passengerName} · {ride.passengers}{' '}
              {ride.passengers === 1 ? 'passenger' : 'passengers'}
            </p>
          </div>
          <span className={`status-badge ${statusClass(ride.status)}`}>{ride.status}</span>
        </div>
        <div className="ride-progress" aria-label={`Ride status: ${ride.status}`}>
          {STEPS.map((name, index) => (
            <div key={name} className={`${index <= step ? 'reached' : ''} ${index === step ? 'current' : ''}`}>
              <span>{index < step ? <i className="bi bi-check" /> : index + 1}</span>
              <small>{name}</small>
            </div>
          ))}
        </div>
        <div className="ride-detail-grid">
          <div>
            <span>Service</span>
            <strong>
              <ServiceBadge name={ride.serviceName} color={ride.serviceColor} small />
            </strong>
          </div>
          <div>
            <span>Fare per head</span>
            <strong>{pesos(ride.farePerHead)}</strong>
          </div>
          <div>
            <span>Total fare</span>
            <strong>{pesos(ride.totalFare)}</strong>
          </div>
          <div>
            <span>Requested</span>
            <strong>{formatRideDate(ride.requestedAt)}</strong>
          </div>
        </div>
        {nextStep && (
          <div className="ride-actions">
            <button
              className="btn btn-gold btn-lg"
              type="button"
              disabled={busy === 'advance'}
              onClick={() => advance(ride)}
            >
              <i className={`bi ${nextStep[2]}`} /> {busy === 'advance' ? 'Updating…' : nextStep[1]}
            </button>
          </div>
        )}
        {withMap && (
          <MapView
            apiRequest={apiRequest}
            eyebrow="YOUR ROUTE"
            title={`${ride.from} → ${ride.to}`}
            pickup={ride.from}
            destination={ride.to}
            segments={[
              { from: ride.from, to: ride.to, serviceName: ride.serviceName, serviceColor: ride.serviceColor },
            ]}
            pickupPoint={ride.pickupPoint}
            destinationPoint={ride.destinationPoint}
            selfLocation={myLocation}
            note={
              ride.finalDestination !== ride.to
                ? `Passenger transfers at ${ride.to} and continues to ${ride.finalDestination}.`
                : 'Blue marker is your real location.'
            }
          />
        )}
      </article>
    );
  };

  const earnings = () => {
    const e = overview?.earnings || {};
    return (
      <section className="content-card">
        <div className="section-heading compact">
          <div>
            <span className="eyebrow">EARNINGS SUMMARY</span>
            <h2>Gross fares</h2>
            <p>Completed rides only. No deductions are applied.</p>
          </div>
        </div>
        <div className="breakdown-list">
          <div>
            <span>Today</span>
            <strong>{pesos(e.daily)}</strong>
          </div>
          <div>
            <span>This week</span>
            <strong>{pesos(e.weekly)}</strong>
          </div>
          <div>
            <span>This month</span>
            <strong>{pesos(e.monthly)}</strong>
          </div>
          <div>
            <span>Completed rides (all time)</span>
            <strong>{e.completedRides ?? 0}</strong>
          </div>
        </div>
      </section>
    );
  };

  const serviceInfo = () => (
    <section className="content-card">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">YOUR VEHICLE</span>
          <h2>Service information</h2>
        </div>
      </div>
      <div className="driver-service">
        {profile.profilePicture ? (
          <img src={profile.profilePicture} alt="Your profile" className="driver-photo" />
        ) : (
          <span className="driver-photo placeholder">
            <i className="bi bi-person" />
          </span>
        )}
        <div>
          <strong className="d-block fs-4">{profile.plateNumber}</strong>
          {vehicleType && (
            <small className="text-muted d-block">
              <i className={`bi ${vehicleIcon}`} /> {vehicleType}
            </small>
          )}
          <ServiceBadge name={profile.serviceName} color={profile.serviceColor} />
        </div>
      </div>
    </section>
  );

  const dashboard = () => {
    const s = overview?.summary || {};
    return (
      <>
        <section className="welcome-banner">
          <div>
            <span className="eyebrow">DRIVER WORKSPACE</span>
            <h2>Good Day, {profile.firstName || user.fullName}!</h2>
            <p>
              You&apos;re ready to serve passengers around Kalibo and Numancia. Check your ride requests and start your
              next journey.
            </p>
          </div>
          <div className="welcome-illustration" aria-hidden="true">
            <i className={`bi ${vehicleIcon}`} />
            <span>{profile.plateNumber}</span>
          </div>
        </section>
        <section className="stat-grid admin-stats">
          {[
            ["Today's completed rides", s.completedToday, 'bi-check2-circle', 'green'],
            ['Pending ride requests', s.pendingRequests, 'bi-inbox', 'gold'],
            ["Today's earnings", pesos(s.earningsToday), 'bi-cash-stack', 'navy'],
            ['Cancelled rides today', s.cancelledToday, 'bi-x-circle', 'navy'],
          ].map(([label, value, icon, color]) => (
            <div className="stat-card" key={label}>
              <span className={`stat-icon ${color}`}>
                <i className={`bi ${icon}`} />
              </span>
              <div>
                <strong>{value ?? 0}</strong>
                <span>{label}</span>
              </div>
            </div>
          ))}
        </section>
        {statusPanel()}
        <div className="dashboard-grid">
          <section className="content-card">
            <div className="section-heading compact">
              <div>
                <span className="eyebrow">RIDE REQUESTS</span>
                <h2>Waiting for you</h2>
              </div>
            </div>
            {requestList()}
          </section>
          <section className="content-card">
            <div className="section-heading compact">
              <div>
                <span className="eyebrow">CURRENT RIDE</span>
                <h2>On the road</h2>
              </div>
            </div>
            {currentRide()}
          </section>
        </div>
        <div className="dashboard-grid">
          {earnings()}
          {serviceInfo()}
        </div>
      </>
    );
  };

  const renderContent = () => {
    if (activePage === 'requests')
      return (
        <>
          {statusPanel()}
          <section className="content-card">{requestList()}</section>
        </>
      );
    if (activePage === 'current')
      return (
        <>
          {statusPanel()}
          {currentRide(true)}
        </>
      );
    if (activePage === 'history') return <DrivingHistory history={history} />;
    if (activePage === 'earnings')
      return (
        <div className="dashboard-grid">
          {earnings()}
          {serviceInfo()}
        </div>
      );
    if (activePage === 'notifications')
      return <Notifications notifications={notifications} onRead={handleRead} onReadAll={handleReadAll} />;
    return dashboard();
  };

  return (
    <div className="app-shell">
      <Sidebar
        role="driver"
        activePage={activePage}
        onNavigate={handleNavigate}
        onLogout={handleLogout}
        unreadCount={unreadCount}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      {sidebarOpen && (
        <button
          className="sidebar-overlay"
          type="button"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <main className="app-main">
        <header className="app-topbar">
          <button
            className="mobile-menu"
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
          >
            <i className="bi bi-list" />
          </button>
          <div>
            <h1>{pageTitle}</h1>
            <p>{pageSubtitle}</p>
          </div>
          <div className="topbar-actions">
            <button className="refresh-button" type="button" onClick={() => loadData(false)} aria-label="Refresh data">
              <i className="bi bi-arrow-clockwise" />
            </button>
            <button
              className="topbar-bell"
              type="button"
              onClick={() => handleNavigate('notifications')}
              aria-label={`${unreadCount} unread notifications`}
            >
              <i className="bi bi-bell" />
              {unreadCount > 0 && <span>{unreadCount}</span>}
            </button>
            <button className="user-chip" type="button" onClick={() => navigate('/profile')}>
              <span>{user.fullName?.charAt(0).toUpperCase()}</span>
              <div>
                <strong>{user.fullName}</strong>
                <small>{profile.plateNumber || 'Driver'}</small>
              </div>
            </button>
          </div>
        </header>
        <div className="app-content">
          {error && (
            <div className="alert alert-danger alert-dismissible" role="alert">
              <i className="bi bi-exclamation-circle" /> {error}
              <button type="button" className="btn-close" onClick={() => setError('')} aria-label="Close" />
            </div>
          )}
          {notice && (
            <div className="alert alert-success alert-dismissible" role="status">
              <i className="bi bi-check-circle" /> {notice}
              <button type="button" className="btn-close" onClick={() => setNotice('')} aria-label="Close" />
            </div>
          )}
          {loading ? <Loading label="Loading your dashboard…" /> : renderContent()}
        </div>
        <footer className="app-footer">Sakay All · All Rights Reserved 2026</footer>
      </main>
    </div>
  );
}

export default DriverDashboard;
