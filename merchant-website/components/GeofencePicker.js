import { useEffect, useRef, useState, useCallback } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';

const DEFAULT_CENTER = [78.9629, 20.5937]; // all of India
const DEFAULT_ZOOM = 4;
const PICKED_ZOOM = 13;

// Matches the server validator: below ~50m a fence sits inside GPS noise and
// would alert constantly; above 200km it is not a working area.
const MIN_RADIUS_M = 50;
const MAX_RADIUS_M = 200000;

const FENCE_COLOR = '#6366f1';

/**
 * A circle as a GeoJSON polygon.
 *
 * Mapbox's circle layer sizes in *pixels*, so a fence drawn that way would
 * change size as the merchant zooms — showing a 500m radius as a different
 * area at every zoom level. A polygon in real coordinates stays honest.
 */
function circlePolygon(lng, lat, radiusM, steps = 96) {
  const coords = [];
  // Degrees of longitude shrink with latitude; degrees of latitude do not.
  const latRadius = radiusM / 111320;
  const lngRadius = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));

  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * 2 * Math.PI;
    coords.push([lng + lngRadius * Math.cos(theta), lat + latRadius * Math.sin(theta)]);
  }

  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [coords] },
  };
}

/** Human-readable distance for the label. */
function formatRadius(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)} km` : `${m} m`;
}

/**
 * Picks the area a salesman must stay inside during a tracking session.
 *
 * @param {{latitude, longitude, radiusM}|null} value
 * @param {(fence: {latitude, longitude, radiusM}|null) => void} onChange
 */
export default function GeofencePicker({ value, onChange }) {
  const mapContainer = useRef(null);
  const map = useRef(null);
  const marker = useRef(null);
  // Kept fresh in an effect, not during render. The map's handlers are bound
  // once and need the latest onChange, but writing a ref while rendering is a
  // side effect in the render phase: under concurrent rendering React may
  // render a tree it never commits, and this would publish that discarded
  // prop to handlers already running.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const [radius, setRadius] = useState(value?.radiusM || 1000);
  const [centre, setCentre] = useState(
    value ? { lng: value.longitude, lat: value.latitude } : null
  );

  // The drag handlers are bound once but need the *current* radius; a ref is
  // the only thing that stays fresh inside them. Written in an effect for the
  // same reason as onChangeRef above — never during render.
  //
  // Has to sit below the useState it seeds from: useRef(radius) reads `radius`
  // during render, so declaring it any higher is a ReferenceError, not a lint
  // preference.
  const radiusRef = useRef(radius);
  useEffect(() => {
    radiusRef.current = radius;
  }, [radius]);

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

  /** Redraw the circle for the current centre and radius. */
  const drawFence = useCallback((lng, lat, radiusM) => {
    if (!map.current || !map.current.getSource) return;
    const data = circlePolygon(lng, lat, radiusM);
    const source = map.current.getSource('geofence');
    if (source) source.setData(data);
  }, []);

  const place = useCallback((lng, lat, radiusM, { fly = false } = {}) => {
    if (!map.current) return;

    if (!marker.current) {
      marker.current = new mapboxgl.Marker({ color: FENCE_COLOR, draggable: true })
        .setLngLat([lng, lat])
        .addTo(map.current);

      marker.current.on('drag', () => {
        const { lng: dLng, lat: dLat } = marker.current.getLngLat();
        drawFence(dLng, dLat, radiusRef.current);
      });
      marker.current.on('dragend', () => {
        const { lng: dLng, lat: dLat } = marker.current.getLngLat();
        setCentre({ lng: dLng, lat: dLat });
        onChangeRef.current({ latitude: dLat, longitude: dLng, radiusM: radiusRef.current });
      });
    } else {
      marker.current.setLngLat([lng, lat]);
    }

    drawFence(lng, lat, radiusM);
    if (fly) map.current.flyTo({ center: [lng, lat], zoom: PICKED_ZOOM });
  }, [drawFence]);

  useEffect(() => {
    if (!token || map.current || !mapContainer.current) return;

    mapboxgl.accessToken = token;
    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/light-v11',
      center: value ? [value.longitude, value.latitude] : DEFAULT_CENTER,
      zoom: value ? PICKED_ZOOM : DEFAULT_ZOOM,
    });

    map.current.addControl(new mapboxgl.NavigationControl(), 'top-left');

    map.current.on('load', () => {
      map.current.addSource('geofence', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.current.addLayer({
        id: 'geofence-fill',
        type: 'fill',
        source: 'geofence',
        paint: { 'fill-color': FENCE_COLOR, 'fill-opacity': 0.15 },
      });
      map.current.addLayer({
        id: 'geofence-outline',
        type: 'line',
        source: 'geofence',
        paint: { 'line-color': FENCE_COLOR, 'line-width': 2 },
      });

      if (value) place(value.longitude, value.latitude, value.radiusM);
    });

    map.current.on('click', (e) => {
      const { lng, lat } = e.lngLat;
      setCentre({ lng, lat });
      place(lng, lat, radiusRef.current, { fly: true });
      onChangeRef.current({ latitude: lat, longitude: lng, radiusM: radiusRef.current });
    });

    return () => {
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleRadiusChange = (next) => {
    setRadius(next);
    if (centre) {
      drawFence(centre.lng, centre.lat, next);
      onChangeRef.current({ latitude: centre.lat, longitude: centre.lng, radiusM: next });
    }
  };

  const clear = () => {
    setCentre(null);
    marker.current?.remove();
    marker.current = null;
    const source = map.current?.getSource?.('geofence');
    if (source) source.setData({ type: 'FeatureCollection', features: [] });
    onChangeRef.current(null);
  };

  if (!token) {
    return (
      <div style={{ padding: '1.5rem', background: 'var(--gray-100)', borderRadius: 8, textAlign: 'center' }}>
        <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
          ⚠️ Mapbox token not configured. Add <code>NEXT_PUBLIC_MAPBOX_TOKEN</code> to set a working area.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
        <span className="text-sm text-gray-500">
          {centre
            ? `Centre ${centre.lat.toFixed(5)}, ${centre.lng.toFixed(5)} · radius ${formatRadius(radius)}`
            : 'Click the map to set the centre of the working area'}
        </span>
        {centre && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={clear}>
            Remove fence
          </button>
        )}
      </div>

      <div
        ref={mapContainer}
        style={{ height: 280, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--gray-200)' }}
      />

      <div style={{ marginTop: '0.75rem' }}>
        <label className="form-label" htmlFor="fence-radius">
          Radius — {formatRadius(radius)}
        </label>
        <input
          id="fence-radius"
          type="range"
          min={MIN_RADIUS_M}
          max={20000}
          step={50}
          value={Math.min(radius, 20000)}
          onChange={(e) => handleRadiusChange(parseInt(e.target.value, 10))}
          disabled={!centre}
          style={{ width: '100%' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem' }}>
          <input
            type="number"
            className="form-input"
            aria-label="Radius in metres"
            min={MIN_RADIUS_M}
            max={MAX_RADIUS_M}
            step={10}
            value={radius}
            disabled={!centre}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10);
              if (Number.isFinite(n)) handleRadiusChange(Math.min(Math.max(n, MIN_RADIUS_M), MAX_RADIUS_M));
            }}
            style={{ width: 120, marginBottom: 0 }}
          />
          <span className="text-sm text-gray-500">metres</span>
        </div>
      </div>

      <p className="text-sm text-gray-500" style={{ marginTop: '0.5rem' }}>
        Drag the pin to move the centre. The salesman is alerted, and so are you, if they
        leave this area while tracking.
      </p>
    </div>
  );
}
