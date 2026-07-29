import { useEffect, useRef, useCallback } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { colorForEmployee, CLIENT_COLOR } from '../lib/markerColors';

// Default center: India
const DEFAULT_CENTER = [78.9629, 20.5937];
const DEFAULT_ZOOM = 4;

/** How long a clicked past ping stays pinned to the map. */
export const HIGHLIGHT_MS = 5000;

/**
 * Build the popup body with DOM nodes and textContent.
 *
 * Employee names and phone numbers are attacker-supplied — a salesman sets
 * their own via PUT /auth/employee/profile — so they must never reach
 * Popup.setHTML(), which parses its argument as HTML.
 */
function buildPopupContent(title, lines) {
  const root = document.createElement('div');
  root.style.cssText = 'font-family:sans-serif;padding:4px;min-width:140px;';

  const heading = document.createElement('strong');
  heading.textContent = title;
  root.append(heading, document.createElement('br'));

  for (const { text, style } of lines) {
    if (!text) continue;
    const el = document.createElement('span');
    el.style.cssText = style;
    el.textContent = text;
    root.append(el, document.createElement('br'));
  }

  return root;
}

/**
 * Marker element for a salesman: a plain filled dot with a white ring.
 *
 * CRITICAL: this element must not carry a CSS `transform` of its own. Mapbox
 * positions a marker by writing `transform: translate(...)` onto the very
 * element you hand it, so any transform set here (the old marker used
 * `rotate(-45deg)` for a teardrop shape) is overwritten every frame and the
 * pin visibly drifts and wobbles while the map is panned. Shape and rotation
 * belong on a child, or are avoided entirely as they are here.
 */
function createSalesmanElement(color) {
  const el = document.createElement('div');
  el.className = 'salesman-marker';
  el.style.cssText = `
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: ${color};
    border: 3px solid #fff;
    box-shadow: 0 1px 4px rgba(0,0,0,0.4);
    cursor: pointer;
  `;
  return el;
}

/**
 * Marker element for a client: a red teardrop pin, matching the mobile app.
 *
 * The teardrop is an inline SVG child, so the wrapper Mapbox transforms stays
 * transform-free — same reasoning as above.
 */
function createClientElement() {
  const el = document.createElement('div');
  el.className = 'client-marker';
  el.style.cssText = 'width:22px;height:30px;cursor:pointer;line-height:0;';
  el.innerHTML = `
    <svg width="22" height="30" viewBox="0 0 22 30" xmlns="http://www.w3.org/2000/svg">
      <path d="M11 0C4.9 0 0 4.9 0 11c0 8.2 11 19 11 19s11-10.8 11-19c0-6.1-4.9-11-11-11z"
            fill="${CLIENT_COLOR}" stroke="#fff" stroke-width="2"/>
      <circle cx="11" cy="11" r="4" fill="#fff"/>
    </svg>
  `;
  return el;
}

export default function MapView({ locations = [], clients = [], flyToLocation = null, highlight = null }) {
  const mapContainer = useRef(null);
  const map = useRef(null);
  const salesmanMarkers = useRef([]);
  const clientMarkers = useRef([]);
  // The temporary pin dropped when a past ping is clicked, and its countdown.
  const historyMarker = useRef(null);
  const historyTimer = useRef(null);

  const clearHighlight = useCallback(() => {
    if (historyTimer.current) {
      clearTimeout(historyTimer.current);
      historyTimer.current = null;
    }
    if (historyMarker.current) {
      historyMarker.current.remove();
      historyMarker.current = null;
    }
  }, []);
  // Which set of pins the camera was last fitted to. Refitting on every
  // position update would yank the map back while the merchant is panning.
  const fittedKey = useRef(null);

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

  useEffect(() => {
    if (!token || map.current) return;

    mapboxgl.accessToken = token;
    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/light-v11',
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
    });

    map.current.addControl(new mapboxgl.NavigationControl(), 'top-left');

    return () => {
      map.current?.remove();
      map.current = null;
    };
  }, [token]);

  // Fly to a specific location when flyToLocation changes
  useEffect(() => {
    if (!map.current || !flyToLocation) return;
    const { lng, lat } = flyToLocation;
    if (isNaN(lng) || isNaN(lat)) return;

    map.current.flyTo({ center: [lng, lat], zoom: 14, duration: 1500 });
  }, [flyToLocation]);

  // ─── Temporary pin for a past ping ────────────────────────────────────
  // Clicking a log entry drops a marker in that salesman's colour, which
  // clears itself after HIGHLIGHT_MS. It is deliberately not part of the
  // salesman-pin effect: those show where people are *now*, and a historic
  // position left among them would misrepresent that.
  useEffect(() => {
    if (!map.current || !highlight) return;

    const lng = parseFloat(highlight.longitude);
    const lat = parseFloat(highlight.latitude);
    if (isNaN(lng) || isNaN(lat)) return;

    // A rapid second click replaces the first marker rather than stacking.
    clearHighlight();

    const el = createSalesmanElement(colorForEmployee(highlight.employee_id));
    el.classList.add('history-marker');

    const marker = new mapboxgl.Marker({ element: el })
      .setLngLat([lng, lat])
      .setPopup(
        new mapboxgl.Popup({ offset: 16 }).setDOMContent(
          buildPopupContent(highlight.employee_name || 'Salesman', [
            { text: 'Past position', style: 'font-size:11px;color:#64748b;font-weight:600;' },
            {
              text: highlight.timestamp ? new Date(highlight.timestamp).toLocaleString('en-IN') : '',
              style: 'font-size:11px;color:#64748b;',
            },
          ])
        )
      )
      .addTo(map.current);

    historyMarker.current = marker;
    historyTimer.current = setTimeout(clearHighlight, HIGHLIGHT_MS);

    return clearHighlight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight]);

  // Unmounting mid-countdown would otherwise leave the timer running against
  // a map that no longer exists.
  useEffect(() => clearHighlight, []);

  // ─── Client pins ──────────────────────────────────────────────────────
  // Separate effect from salesmen: clients change rarely, salesmen change
  // every couple of minutes, and rebuilding one should not disturb the other.
  useEffect(() => {
    if (!map.current || !token) return;

    clientMarkers.current.forEach((m) => m.remove());
    clientMarkers.current = [];

    clients.forEach((client) => {
      const lng = parseFloat(client.longitude);
      const lat = parseFloat(client.latitude);
      if (isNaN(lng) || isNaN(lat)) return;

      const popup = new mapboxgl.Popup({ offset: 28 }).setDOMContent(
        buildPopupContent(client.business_name || 'Client', [
          { text: client.phone_number, style: 'color:#64748b;font-size:12px;' },
          { text: client.address, style: 'color:#64748b;font-size:12px;' },
          { text: 'Client', style: `color:${CLIENT_COLOR};font-size:11px;font-weight:600;` },
        ])
      );

      clientMarkers.current.push(
        new mapboxgl.Marker({ element: createClientElement(), anchor: 'bottom' })
          .setLngLat([lng, lat])
          .setPopup(popup)
          .addTo(map.current)
      );
    });
  }, [clients, token]);

  // ─── Salesman pins ────────────────────────────────────────────────────
  useEffect(() => {
    if (!map.current || !token) return;

    salesmanMarkers.current.forEach((m) => m.remove());
    salesmanMarkers.current = [];

    locations.forEach((loc) => {
      const lng = parseFloat(loc.longitude);
      const lat = parseFloat(loc.latitude);
      if (isNaN(lng) || isNaN(lat)) return;

      const color = colorForEmployee(loc.employee_id);

      const popup = new mapboxgl.Popup({ offset: 16 }).setDOMContent(
        buildPopupContent(loc.name || 'Salesman', [
          { text: loc.phone_number, style: 'color:#64748b;font-size:12px;' },
          { text: `${lat.toFixed(4)}, ${lng.toFixed(4)}`, style: 'color:#64748b;font-size:12px;' },
          {
            text: loc.last_location_time
              ? new Date(loc.last_location_time).toLocaleString()
              : 'Just now',
            style: 'color:#94a3b8;font-size:11px;',
          },
        ])
      );

      salesmanMarkers.current.push(
        new mapboxgl.Marker({ element: createSalesmanElement(color), anchor: 'center' })
          .setLngLat([lng, lat])
          .setPopup(popup)
          .addTo(map.current)
      );
    });

    // Fit only when *which* pins are shown changes — not when they merely move.
    const key = [
      ...locations.map((l) => l.employee_id),
      ...clients.map((c) => c.client_id),
    ].sort().join('|');

    if (key && key !== fittedKey.current) {
      const bounds = new mapboxgl.LngLatBounds();
      let any = false;

      [...locations, ...clients].forEach((p) => {
        const lng = parseFloat(p.longitude);
        const lat = parseFloat(p.latitude);
        if (!isNaN(lng) && !isNaN(lat)) {
          bounds.extend([lng, lat]);
          any = true;
        }
      });

      if (any) {
        map.current.fitBounds(bounds, { padding: 60, maxZoom: 14 });
        fittedKey.current = key;
      }
    }
  }, [locations, clients, token]);

  if (!token) {
    return (
      <div
        className="map-container"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--gray-100)',
        }}
      >
        <p className="text-gray-500">
          ⚠️ Mapbox token not configured. Add <code>NEXT_PUBLIC_MAPBOX_TOKEN</code> to your env.
        </p>
      </div>
    );
  }

  return <div ref={mapContainer} className="map-container" />;
}
