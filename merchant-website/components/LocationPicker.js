import { useEffect, useRef, useState, useCallback } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';

// Same default view as the dashboard map: all of India.
const DEFAULT_CENTER = [78.9629, 20.5937];
const DEFAULT_ZOOM = 4;
const PICKED_ZOOM = 15;

/**
 * Map location picker for a client's storefront.
 *
 * Uses Mapbox, the same SDK (and the same NEXT_PUBLIC_MAPBOX_TOKEN) as the
 * dashboard tracking map, so there is no second maps account to maintain.
 *
 * Three ways to set the pin, because dragging across a world map is painful:
 * search for a place, click the map, or drag the marker.
 *
 * @param {{lat: number, lng: number}|null} value
 * @param {(coords: {lat: number, lng: number}) => void} onChange
 * @param {(placeName: string) => void} [onAddressResolved] - fired on search pick
 */
export default function LocationPicker({ value, onChange, onAddressResolved }) {
  const mapContainer = useRef(null);
  const map = useRef(null);
  const marker = useRef(null);
  // Kept fresh in an effect, not during render. The map's event handlers are
  // bound once and need the latest onChange, but writing a ref while
  // rendering is a side effect in the render phase: under concurrent
  // rendering React may render a tree it never commits, and this would
  // publish that discarded prop to handlers already running.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

  /** Move (or create) the marker and report the new position upward. */
  const placeMarker = useCallback((lng, lat, { fly = false } = {}) => {
    if (!map.current) return;

    if (!marker.current) {
      marker.current = new mapboxgl.Marker({ color: '#6366f1', draggable: true })
        .setLngLat([lng, lat])
        .addTo(map.current);

      marker.current.on('dragend', () => {
        const { lng: dLng, lat: dLat } = marker.current.getLngLat();
        onChangeRef.current({ lat: dLat, lng: dLng });
      });
    } else {
      marker.current.setLngLat([lng, lat]);
    }

    if (fly) map.current.flyTo({ center: [lng, lat], zoom: PICKED_ZOOM });
  }, []);

  // ─── Initialise the map once ──────────────────────────────────────────
  useEffect(() => {
    if (!token || map.current || !mapContainer.current) return;

    mapboxgl.accessToken = token;
    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: value ? [value.lng, value.lat] : DEFAULT_CENTER,
      zoom: value ? PICKED_ZOOM : DEFAULT_ZOOM,
    });

    map.current.addControl(new mapboxgl.NavigationControl(), 'top-right');

    map.current.on('click', (e) => {
      placeMarker(e.lngLat.lng, e.lngLat.lat);
      onChangeRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });

    if (value) placeMarker(value.lng, value.lat);

    return () => {
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
    // Deliberately mount-only: `value` changes afterwards come from this
    // component itself, and re-running would fight the user's own dragging.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, placeMarker]);

  // Reflect a value set from outside (e.g. opening the edit modal).
  useEffect(() => {
    if (value && map.current) placeMarker(value.lng, value.lat, { fly: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng]);

  // ─── Place search (Mapbox Geocoding, covered by the same token) ───────
  const search = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;

    setSearching(true);
    setSearchError('');
    try {
      const res = await fetch(
        `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query.trim())}.json` +
        `?access_token=${token}&limit=5`
      );
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = await res.json();
      setResults(data.features || []);
      if ((data.features || []).length === 0) setSearchError('No places matched that search.');
    } catch (err) {
      setSearchError(err.message);
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const choose = (feature) => {
    const [lng, lat] = feature.center;
    placeMarker(lng, lat, { fly: true });
    onChange({ lat, lng });
    onAddressResolved?.(feature.place_name);
    setResults([]);
    setQuery(feature.place_name);
  };

  if (!token) {
    return (
      <div
        style={{
          padding: '1.5rem',
          background: 'var(--gray-100)',
          borderRadius: 8,
          textAlign: 'center',
        }}
      >
        <p className="text-gray-500" style={{ fontSize: '0.875rem' }}>
          ⚠️ Mapbox token not configured. Add <code>NEXT_PUBLIC_MAPBOX_TOKEN</code> to
          your environment to pick locations on a map.
        </p>
        <p className="text-gray-500" style={{ fontSize: '0.8rem', marginTop: '0.5rem' }}>
          You can still enter coordinates manually below.
        </p>
      </div>
    );
  }

  return (
    <div>
      <label className="form-label" htmlFor="place-search">
        Search for the shop, street or area
      </label>
      {/* Using a <div> with onKeyDown instead of a <form> to avoid nested-
          form issues when this component is placed inside another <form>
          (pressing Enter in a nested <form> can submit the parent form). */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <input
          id="place-search"
          className="form-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(e); } }}
          aria-label="Search for a place"
          style={{ marginBottom: 0, flex: 1 }}
        />
        <button type="button" className="btn btn-secondary btn-sm" onClick={search} disabled={searching}>
          {searching ? '…' : 'Search'}
        </button>
      </div>

      {searchError && (
        <p style={{ fontSize: '0.8rem', color: '#ef4444', marginBottom: '0.5rem' }}>{searchError}</p>
      )}

      {results.length > 0 && (
        <ul
          style={{
            listStyle: 'none',
            margin: '0 0 0.5rem',
            padding: 0,
            border: '1px solid var(--gray-200)',
            borderRadius: 8,
            maxHeight: 160,
            overflowY: 'auto',
          }}
        >
          {results.map((feature) => (
            <li key={feature.id}>
              <button
                type="button"
                onClick={() => choose(feature)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '0.5rem 0.75rem',
                  background: 'none',
                  border: 'none',
                  borderBottom: '1px solid var(--gray-100)',
                  cursor: 'pointer',
                  fontSize: '0.85rem',
                }}
              >
                {feature.place_name}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div
        ref={mapContainer}
        style={{ height: 280, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--gray-200)' }}
      />

      <p style={{ fontSize: '0.75rem', color: 'var(--gray-500)', marginTop: '0.5rem' }}>
        {value
          ? `📍 Pinned at ${value.lat.toFixed(6)}, ${value.lng.toFixed(6)} — click the map or drag the pin to adjust.`
          : 'Click the map to drop a pin, or search above.'}
      </p>
    </div>
  );
}
