'use client';
import * as React from 'react';
import { cn } from '../lib/cn';

/**
 * One point on a `LiveMap`. Coordinates are WGS84 decimal degrees; `lat`/`lng` are never
 * rendered as text, so no PII belongs here — only a trip, bus or stop label.
 */
export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  /** Accessible + popup label, e.g. "ABC 1 · Lusaka → Ndola". */
  label: string;
  /** Marker colour: `live` for a fresh GPS fix, `idle` for a stale one, `stop` for a terminal. */
  tone?: 'live' | 'idle' | 'stop';
}

export interface LiveMapProps {
  markers: readonly MapMarker[];
  /** Optional polyline (route or travelled path), drawn beneath the markers. */
  path?: readonly { lat: number; lng: number }[];
  /** Accessible name for the map region. */
  label: string;
  /** Raster tile template, e.g. `https://tile.example/{z}/{x}/{y}.png`. Omit for a blank canvas. */
  tileUrl?: string;
  /** Required by most tile providers when `tileUrl` is set. */
  attribution?: string;
  /** Initial zoom when there are no markers to fit. */
  zoom?: number;
  center?: { lat: number; lng: number };
  className?: string;
  /** Height in CSS pixels; defaults to 320. */
  height?: number;
}

const TONE_COLOUR: Record<NonNullable<MapMarker['tone']>, string> = {
  live: '#1E9E1E',
  idle: '#9CA3AF',
  stop: '#0A1F4D',
};

/** Blank style: no external requests, so the map works offline and needs no tile licence. */
function baseStyle(tileUrl?: string, attribution?: string) {
  const sources = tileUrl
    ? { tiles: { type: 'raster' as const, tiles: [tileUrl], tileSize: 256, attribution } }
    : {};
  const layers: unknown[] = [
    { id: 'background', type: 'background', paint: { 'background-color': '#EEF2F7' } },
  ];
  if (tileUrl) {
    layers.push({ id: 'tiles', type: 'raster', source: 'tiles', paint: { 'raster-opacity': 1 } });
  }
  return { version: 8 as const, sources, layers };
}

/**
 * MapLibre map with Bus-It markers. `maplibre-gl` is imported on mount only, so the component
 * is safe in a Server Component tree and adds nothing to the initial bundle. With no
 * `tileUrl` it renders a blank canvas plus markers — dev-safe, no tile provider required.
 */
export function LiveMap({
  markers,
  path,
  label,
  tileUrl,
  attribution,
  zoom = 6,
  center = { lat: -13.1339, lng: 27.8493 },
  className,
  height = 320,
}: LiveMapProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<{ remove: () => void } | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    const node = containerRef.current;
    if (!node) return;

    void (async () => {
      try {
        const maplibregl = (await import('maplibre-gl')).default;
        if (cancelled) return;

        const map = new maplibregl.Map({
          container: node,
          style: baseStyle(tileUrl, attribution) as never,
          center: [center.lng, center.lat],
          zoom,
          attributionControl: false,
        });
        mapRef.current = map;

        map.on('load', () => {
          if (cancelled) return;
          if (path && path.length > 1) {
            map.addSource('path', {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'LineString',
                  coordinates: path.map((p) => [p.lng, p.lat]),
                },
              },
            });
            map.addLayer({
              id: 'path',
              type: 'line',
              source: 'path',
              paint: { 'line-color': '#0A1F4D', 'line-width': 3, 'line-opacity': 0.6 },
            });
          }

          for (const marker of markers) {
            const el = document.createElement('div');
            el.setAttribute('role', 'img');
            el.setAttribute('aria-label', marker.label);
            el.title = marker.label;
            el.style.cssText = [
              'width:14px',
              'height:14px',
              'border-radius:9999px',
              'border:2px solid #fff',
              'box-shadow:0 1px 3px rgba(0,0,0,.4)',
              `background:${TONE_COLOUR[marker.tone ?? 'live']}`,
            ].join(';');
            new maplibregl.Marker({ element: el }).setLngLat([marker.lng, marker.lat]).addTo(map);
          }

          if (markers.length === 1) {
            map.jumpTo({ center: [markers[0]!.lng, markers[0]!.lat], zoom: 11 });
          } else if (markers.length > 1) {
            const bounds = new maplibregl.LngLatBounds();
            for (const m of markers) bounds.extend([m.lng, m.lat]);
            map.fitBounds(bounds, { padding: 48, maxZoom: 12, duration: 0 });
          }
        });
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // The map is created once; marker changes are handled by remounting via `key` upstream.
  }, []);

  if (failed) {
    return (
      <div
        className={cn(
          'flex items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground',
          className,
        )}
        style={{ height }}
        role="status"
      >
        Map unavailable — positions are listed below.
      </div>
    );
  }

  return (
    <div className={cn('relative', className)} style={{ height }}>
      <div
        ref={containerRef}
        role="region"
        aria-label={label}
        className="h-full w-full overflow-hidden rounded-md border"
        style={{ position: 'relative' }}
      />
      {tileUrl && attribution ? (
        <span className="absolute bottom-0 right-0 rounded-tl bg-background/80 px-1 text-[10px] text-muted-foreground">
          {attribution}
        </span>
      ) : null}
    </div>
  );
}
