'use client';

import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  statusColorExpression,
  ROAD_STYLE,
  STATUS_COLORS,
  ROUTE_COLORS,
  ZONE_COLORS,
  CHEVRON,
  chevronOpacityExpression,
} from '../../config/colors';
import { API, ROUTE_MAX_AGE_HOURS, ROUTE_ANIMATION, VEHICLE_ICON } from '../../config/settings';
import { THEME } from '../../config/theme';

// Filters that match nothing, used to clear a highlight
const NO_ROUTE = ['==', ['get', 'routing_id'], -1];
const NO_ZONE = ['==', ['get', 'id'], -1];

// Where routes overlap on a road, only the newest route's chevrons are drawn
const IS_NEWEST = ['==', ['get', 'is_newest'], true];
const BOTH = ['==', ['get', 'both_ways'], true];
const ONE = ['==', ['get', 'both_ways'], false];

function isRoute(id) {
  return ['==', ['get', 'routing_id'], id];
}

// selection filters: one route, split by whether the road was driven both ways
function routeFilter(id, bothWays) {
  return ['all', isRoute(id), bothWays ? BOTH : ONE];
}

// The route with the newest last_edited in the display data (higher routing_id wins a tie)
function findLastEdited(routes) {
  let best = null;
  for (const { properties: p } of routes.features) {
    const time = Date.parse(p.last_edited);
    if (!best || time > best.time || (time === best.time && p.routing_id > best.id)) {
      best = { id: p.routing_id, time };
    }
  }
  return best ? best.id : null;
}

// ---- map toggle buttons ----

const ROUTES_ICON = `
<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" aria-hidden="true" style="display:block;margin:auto">
  <circle cx="6" cy="18" r="2.5" />
  <circle cx="18" cy="6" r="2.5" />
  <path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" />
</svg>`;

// A MapLibre control: a stack of on/off buttons, styled like the zoom buttons.
// Each toggle is { title, icon, onChange(isOn) }; add to the list to get another button.
function makeToggleControl(toggles) {
  let container = null;
  return {
    onAdd() {
      container = document.createElement('div');
      container.className = 'maplibregl-ctrl maplibregl-ctrl-group';

      for (const { title, icon, onChange } of toggles) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = title;
        button.setAttribute('aria-label', title);
        button.innerHTML = icon;

        let on = false;
        const paint = () => {
          button.setAttribute('aria-pressed', String(on));
          button.style.backgroundColor = on ? ROUTE_COLORS.selected : '';
          button.style.color = on ? '#ffffff' : '#333333';
        };
        button.addEventListener('click', () => {
          on = !on;
          paint();
          onChange(on);
        });
        paint();
        container.append(button);
      }
      return container;
    },
    onRemove() {
      container?.remove();
    },
  };
}

// A MapLibre control that shows a small legend: a title and one swatch per item.
function makeLegendControl(title, items) {
  let container = null;
  return {
    onAdd() {
      container = document.createElement('div');
      container.className = 'maplibregl-ctrl';
      Object.assign(container.style, {
        background: THEME.colors.color2,
        color: THEME.colors.tile,
        borderRadius: '10px',
        padding: '8px 10px',
        fontSize: '12px',
        lineHeight: '1.3',
      });

      const heading = document.createElement('div');
      heading.textContent = title;
      heading.style.fontWeight = '700';
      heading.style.marginBottom = '4px';
      container.append(heading);

      for (const { label, color } of items) {
        const line = document.createElement('div');
        line.style.display = 'flex';
        line.style.alignItems = 'center';
        line.style.gap = '6px';

        const swatch = document.createElement('span');
        Object.assign(swatch.style, {
          width: '12px',
          height: '12px',
          flex: 'none',
          borderRadius: '3px',
          background: color,
          border: `0.5px solid ${THEME.colors.textOnDark}`,
        });

        line.append(swatch, document.createTextNode(label));
        container.append(line);
      }
      return container;
    },
    onRemove() {
      container?.remove();
    },
  };
}

// One chevron tile, repeated along each route line by the map.
// alternating = true draws a forward chevron followed by a backward one (› ‹).
function makeChevronImage(color, alternating = false) {
  const ratio = 2;
  const h = CHEVRON.thickness;
  const body = h * CHEVRON.length;
  const notch = h * CHEVRON.depth;
  const w = body + h * CHEVRON.gap;
  const pad = CHEVRON.outline;
  const cells = alternating ? 2 : 1;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * cells * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);

  function drawChevron(offset, mirrored) {
    const fx = (x) => (mirrored ? offset + body + pad - x : offset + x);
    ctx.beginPath();
    ctx.moveTo(fx(pad), pad);
    ctx.lineTo(fx(body - notch), pad);
    ctx.lineTo(fx(body), h / 2);
    ctx.lineTo(fx(body - notch), h - pad);
    ctx.lineTo(fx(pad), h - pad);
    ctx.lineTo(fx(pad + notch), h / 2);
    ctx.closePath();
    ctx.lineWidth = CHEVRON.outline;
    ctx.strokeStyle = ROUTE_COLORS.arrowOutline;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
  }

  drawChevron(0, false);
  if (alternating) drawChevron(w, true);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

// Loads a square PNG and shrinks it to px x px (drawn at 2x for sharpness on retina screens)
async function loadIcon(url, px) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const size = Math.round(px * 2);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size);
}

// replay animation helpers 
function metersBetween([lng1, lat1], [lng2, lat2]) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function lineLength(geometry) {
  const lines = geometry.type === 'MultiLineString' ? geometry.coordinates : [geometry.coordinates];
  let total = 0;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) total += metersBetween(line[i - 1], line[i]);
  }
  return total;
}

function planAnimation(features) {
  const raw = features.map((f) =>
    Math.max(ROUTE_ANIMATION.minLegMs, lineLength(f.geometry) * ROUTE_ANIMATION.msPerMeter),
  );
  const total = raw.reduce((a, b) => a + b, 0);
  const scale = total > ROUTE_ANIMATION.maxTotalMs ? ROUTE_ANIMATION.maxTotalMs / total : 1;
  let acc = 0;
  return raw.map((ms) => (acc += ms * scale));
}

function boxAround(point, pad = 6) {
  return [
    [point.x - pad, point.y - pad],
    [point.x + pad, point.y + pad],
  ];
}

function row(label, value) {
  const div = document.createElement('div');
  const strong = document.createElement('strong');
  strong.textContent = `${label} `;
  div.append(strong, document.createTextNode(value));
  return div;
}

function makeTitle(text) {
  const title = document.createElement('div');
  title.textContent = text;
  title.style.fontWeight = '600';
  title.style.fontSize = '14px';
  title.style.marginBottom = '4px';
  title.style.paddingRight = '16px';
  return title;
}

// Props (all optional, set by Dashboard):
export default function OpsMap({ refreshKey = 0, selectedRouteId = null, onSelectRoute, replayRequest = null }) {
  const containerRef = useRef(null);
  const apiRef = useRef(null); // lets the effects further down call functions inside the map effect
  const onSelectRouteRef = useRef(onSelectRoute);
  const lastRefreshKey = useRef(refreshKey);

  // keep the latest callback without restarting the map when it changes
  useEffect(() => {
    onSelectRouteRef.current = onSelectRoute;
  });

  useEffect(() => {
    maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: 'https://tiles.openfreemap.org/styles/positron',
      center: [-77.0318, 38.925],
      zoom: 13.4,
    });

    map.addControl(new maplibregl.NavigationControl(), 'top-right');
    map.addControl(
      makeLegendControl('Road status', [
        { label: 'Open', color: STATUS_COLORS.open },
        { label: 'Partial', color: STATUS_COLORS.partial },
        { label: 'Closed', color: STATUS_COLORS.closed },
      ]),
      'bottom-left',
    );

    let cancelled = false;
    let popup = null;
    let anim = null; // token for the running animation, null when idle
    const legsByRoute = new Map(); // routing_id -> per-leg features, in order
    let current = null; // routing_id of the route highlighted right now, null if none
    let showAll = false; // the "all routes" toggle
    let lastEditedId = null; // routing_id of the most recently edited route
    let refreshSeq = 0; // so a slow, older refresh can't overwrite a newer one
    const notify = (id) => onSelectRouteRef.current?.(id);

    // rebuilds legsByRoute from the /routes/latest response
    function indexLegs(legs) {
      legsByRoute.clear();
      for (const f of legs.features) {
        const id = f.properties.routing_id;
        if (!legsByRoute.has(id)) legsByRoute.set(id, []);
        legsByRoute.get(id).push(f);
      }
      for (const list of legsByRoute.values()) {
        list.sort((a, b) => a.properties.seq - b.properties.seq);
      }
    }

    // visibility and selection helpers
    function applyVisibility() {
      if (!map.getLayer('route-chevrons-both-selected')) return; // route layers not added yet

      // gray lines
      let gray;
      if (showAll) {
        // every route, newest per shared road
        gray = IS_NEWEST;
      } else if (lastEditedId === null || lastEditedId === current) {
        gray = NO_ROUTE;
      } else {
        const taken = anim ? [] : (legsByRoute.get(current) ?? []).map((f) => f.properties.centerline_code);
        gray = [
          'all',
          isRoute(lastEditedId),
          ['!', ['in', ['get', 'centerline_code'], ['literal', taken]]],
        ];
      }
      map.setFilter('route-chevrons', ['all', gray, ONE]);
      map.setFilter('route-chevrons-both', ['all', gray, BOTH]);

      // purple lines: the selected route, once any replay has finished
      const purple = current !== null && !anim;
      map.setFilter('route-chevrons-selected', purple ? routeFilter(current, false) : NO_ROUTE);
      map.setFilter('route-chevrons-both-selected', purple ? routeFilter(current, true) : NO_ROUTE);

      let hit = gray;
      if (showAll) hit = IS_NEWEST;
      else if (current !== null) hit = ['any', gray, isRoute(current)];
      map.setFilter('route-hit', hit);
    }

    function highlightZone(zoneFilter) {
      if (map.getLayer('zone-selected')) map.setFilter('zone-selected', zoneFilter);
    }

    function clearAnimLayers() {
      if (map.getLayer('anim-trail')) map.setFilter('anim-trail', NO_ROUTE);
      if (map.getLayer('anim-head')) map.setFilter('anim-head', NO_ROUTE);
    }

    function stopAnimation() {
      anim = null; // any pending frame sees this and stops
      clearAnimLayers();
      applyVisibility();
    }

    function startAnimation(routeId, onDone) {
      const feats = legsByRoute.get(routeId);
      if (!feats || feats.length === 0) {
        applyVisibility();
        onDone();
        return;
      }

      const ends = planAnimation(feats);
      const token = { routeId };
      anim = token;
      applyVisibility();

      const start = performance.now();
      let shown = -1;

      function frame(now) {
        if (anim !== token) return; // cancelled
        const t = now - start;
        const i = ends.findIndex((end) => t < end);

        if (i === -1) {
          // finished: back to the normal view of the whole route
          stopAnimation();
          onDone();
          return;
        }

        if (i !== shown) {
          shown = i;
          const seq = feats[i].properties.seq;
          const sameRoute = ['==', ['get', 'routing_id'], routeId];
          map.setFilter('anim-trail', ['all', sameRoute, ['<', ['get', 'seq'], seq]]);
          map.setFilter('anim-head', ['all', sameRoute, ['==', ['get', 'seq'], seq]]);
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }

    function removePopup() {
      if (popup) {
        const old = popup;
        popup = null;
        old.remove();
      }
    }

    function resetSelection() {
      current = null;
      stopAnimation();
      highlightZone(NO_ZONE);
      notify(null);
    }

    function clearSelection() {
      removePopup();
      resetSelection();
    }

    function showPopup(content, lngLat) {
      const p = new maplibregl.Popup({ closeButton: true })
        .setLngLat(lngLat)
        .setDOMContent(content)
        .addTo(map);
      p.on('close', () => {
        if (popup === p) {
          popup = null;
          resetSelection();
        }
      });
      popup = p;
    }

    function selectRoute(props, lngLat) {
      removePopup();
      current = props.routing_id;
      stopAnimation();
      highlightZone(NO_ZONE);
      notify(props.routing_id);

      const box = document.createElement('div');
      box.style.color = '#1c1c1e';
      box.style.fontSize = '13px';
      box.append(
        makeTitle(props.vehicle_name ?? 'Unknown vehicle'),
        row('Operator:', props.operator_name ?? props.operator_code ?? '—'),
        row('Created:', new Date(props.created_at).toLocaleString()),
      );
      startAnimation(props.routing_id, () => showPopup(box, lngLat));
    }

    function selectZone(props, lngLat) {
      removePopup();
      current = null;
      stopAnimation();
      highlightZone(['==', ['get', 'id'], props.id]);
      notify(null);

      const box = document.createElement('div');
      box.style.color = '#1c1c1e';
      box.style.fontSize = '13px';
      box.append(makeTitle(`Zone ${props.zone_code}`));
      showPopup(box, lngLat);
    }

    // Refetch everything a route action can change and push it into the existing map sources.
    async function refresh() {
      const my = ++refreshSeq;
      const q = `max_age_hours=${ROUTE_MAX_AGE_HOURS}`;
      try {
        const [roads, routes, legs, positions] = await Promise.all([
          fetch(`${API}/road-status`).then((r) => r.json()),
          fetch(`${API}/routes/latest/display?${q}`).then((r) => r.json()),
          fetch(`${API}/routes/latest?${q}`).then((r) => r.json()),
          fetch(`${API}/routes/latest/positions?${q}`).then((r) => r.json()),
        ]);
        if (cancelled || my !== refreshSeq) return;
        map.getSource('road-status')?.setData(roads);
        map.getSource('routes')?.setData(routes);
        map.getSource('route-legs')?.setData(legs);
        indexLegs(legs);
        lastEditedId = findLastEdited(routes);
        applyVisibility();
        map.getSource('vehicle-positions')?.setData(positions);
      } catch (err) {
        console.error('Failed to refresh map data', err);
      }
    }

    // Highlight a route the widget just changed: no popup, no replay, just the purple chevrons.
    function showExternal(routeId) {
      removePopup();
      current = routeId;
      stopAnimation();
      highlightZone(NO_ZONE);
    }

    // Replay a route picked in the table: same as a map click, but with no popup.
    function replayRoute(routeId) {
      removePopup();
      current = routeId;
      stopAnimation();
      highlightZone(NO_ZONE);
      notify(routeId);
      startAnimation(routeId, () => {});
    }

    apiRef.current = { refresh, showExternal, replayRoute, getCurrent: () => current };

    map.addControl(
      makeToggleControl([
        {
          title: 'Show all routes',
          icon: ROUTES_ICON,
          onChange: (on) => {
            showAll = on;
            applyVisibility();
          },
        },
      ]),
      'top-left',
    );

    // ---- layers ----

    map.on('load', async () => {
      // roads (bottom)
      try {
        const res = await fetch(`${API}/road-status`);
        const roads = await res.json();
        if (cancelled) return;

        map.addSource('road-status', { type: 'geojson', data: roads });
        map.addLayer({
          id: 'road-status-fill',
          type: 'fill',
          source: 'road-status',
          paint: { 'fill-color': statusColorExpression, 'fill-opacity': ROAD_STYLE.fillOpacity },
        });
        map.addLayer({
          id: 'road-status-outline',
          type: 'line',
          source: 'road-status',
          paint: {
            'line-color': statusColorExpression,
            'line-opacity': ROAD_STYLE.outlineOpacity,
            'line-width': ROAD_STYLE.outlineWidth,
          },
        });
      } catch (err) {
        console.error('Failed to load roads', err);
      }

      // zones: dashed outlines, plus a nearly invisible fill so a click anywhere inside a zone is detected
      try {
        const res = await fetch(`${API}/zones`);
        const zones = await res.json();
        if (cancelled) return;

        map.addSource('zones', { type: 'geojson', data: zones });
        map.addLayer({
          id: 'zone-hit',
          type: 'fill',
          source: 'zones',
          paint: { 'fill-color': '#000000', 'fill-opacity': 0.01 },
        });
        map.addLayer({
          id: 'zone-dash',
          type: 'line',
          source: 'zones',
          paint: {
            'line-color': ZONE_COLORS.dash,
            'line-opacity': ZONE_COLORS.dashOpacity,
            'line-width': ZONE_COLORS.dashWidth,
            'line-dasharray': ZONE_COLORS.dashPattern,
          },
        });
      } catch (err) {
        console.error('Failed to load zones', err);
      }

      // latest route per vehicle, drawn as repeating chevrons (applyVisibility picks which show)
      try {
        const q = `max_age_hours=${ROUTE_MAX_AGE_HOURS}`;
        // display data (merged passes) for the resting view; faithful per-leg data for the replay
        const [displayRes, legsRes] = await Promise.all([
          fetch(`${API}/routes/latest/display?${q}`),
          fetch(`${API}/routes/latest?${q}`),
        ]);
        const routes = await displayRes.json();
        const legs = await legsRes.json();
        if (cancelled) return;

        indexLegs(legs);
        lastEditedId = findLastEdited(routes);

        map.addImage('chevron-gray', makeChevronImage(ROUTE_COLORS.line), { pixelRatio: 2 });
        map.addImage('chevron-selected', makeChevronImage(ROUTE_COLORS.selected), { pixelRatio: 2 });
        map.addImage('chevron-both-gray', makeChevronImage(ROUTE_COLORS.line, true), { pixelRatio: 2 });
        map.addImage('chevron-both-selected', makeChevronImage(ROUTE_COLORS.selected, true), { pixelRatio: 2 });
        map.addSource('routes', { type: 'geojson', data: routes });
        map.addSource('route-legs', { type: 'geojson', data: legs });

        // invisible, slightly wider line so routes are easy to click
        map.addLayer({
          id: 'route-hit',
          type: 'line',
          source: 'routes',
          filter: NO_ROUTE,
          paint: { 'line-color': '#000000', 'line-opacity': 0.01, 'line-width': CHEVRON.thickness + 6 },
        });

        // visible chevrons: newest route per road only
        map.addLayer({
          id: 'route-chevrons',
          type: 'line',
          source: 'routes',
          filter: NO_ROUTE,
          paint: {
            'line-pattern': 'chevron-gray',
            'line-width': CHEVRON.thickness,
            'line-opacity': chevronOpacityExpression,
          },
        });
        map.addLayer({
          id: 'route-chevrons-both',
          type: 'line',
          source: 'routes',
          filter: NO_ROUTE,
          paint: {
            'line-pattern': 'chevron-both-gray',
            'line-width': CHEVRON.thickness,
            'line-opacity': chevronOpacityExpression,
          },
        });

        // the selected route, every road, even where a newer route covers it
        map.addLayer({
          id: 'route-chevrons-selected',
          type: 'line',
          source: 'routes',
          filter: NO_ROUTE,
          paint: { 'line-pattern': 'chevron-selected', 'line-width': CHEVRON.thickness },
        });
        map.addLayer({
          id: 'route-chevrons-both-selected',
          type: 'line',
          source: 'routes',
          filter: NO_ROUTE,
          paint: { 'line-pattern': 'chevron-both-selected', 'line-width': CHEVRON.thickness },
        });

        // replay: legs already driven (dimmed) and the leg being driven now (full strength)
        map.addLayer({
          id: 'anim-trail',
          type: 'line',
          source: 'route-legs',
          filter: NO_ROUTE,
          paint: {
            'line-pattern': 'chevron-selected',
            'line-width': CHEVRON.thickness,
            'line-opacity': CHEVRON.trailOpacity,
          },
        });
        map.addLayer({
          id: 'anim-head',
          type: 'line',
          source: 'route-legs',
          filter: NO_ROUTE,
          paint: { 'line-pattern': 'chevron-selected', 'line-width': CHEVRON.thickness },
        });

        applyVisibility();
      } catch (err) {
        console.error('Failed to load routes', err);
      }

      try {
        const res = await fetch(`${API}/routes/latest/positions?max_age_hours=${ROUTE_MAX_AGE_HOURS}`);
        const positions = await res.json();
        const [plowIcon, salterIcon] = await Promise.all([
          loadIcon(VEHICLE_ICON.plowUrl, VEHICLE_ICON.size),
          loadIcon(VEHICLE_ICON.salterUrl, VEHICLE_ICON.size),
        ]);
        if (cancelled) return;

        map.addImage('vehicle-plow', plowIcon, { pixelRatio: 2 });
        map.addImage('vehicle-salter', salterIcon, { pixelRatio: 2 });
        map.addSource('vehicle-positions', { type: 'geojson', data: positions });

        map.addLayer({
          id: 'vehicle-points',
          type: 'symbol',
          source: 'vehicle-positions',
          filter: ['==', ['get', 'at_depot'], false], // trucks parked at the depot aren't shown
          layout: {
            'icon-image': ['case', ['get', 'has_plow'], 'vehicle-plow', 'vehicle-salter'],
            'icon-rotation-alignment': 'viewport', // stays upright
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
        });
      } catch (err) {
        console.error('Failed to load vehicle positions', err);
      }

      // selected zone: solid, double width, added last so it sits on top of everything
      if (map.getSource('zones')) {
        map.addLayer({
          id: 'zone-selected',
          type: 'line',
          source: 'zones',
          filter: NO_ZONE,
          paint: {
            'line-color': ZONE_COLORS.selected,
            'line-width': ZONE_COLORS.dashWidth * 2,
          },
        });
      }
    });

    // ---- clicks ----

    map.on('click', (e) => {
      // a vehicle symbol selects its route, same as clicking the route itself
      const vehicleHits = map.getLayer('vehicle-points')
        ? map.queryRenderedFeatures(boxAround(e.point, 4), { layers: ['vehicle-points'] })
        : [];
      if (vehicleHits.length) {
        selectRoute(vehicleHits[0].properties, e.lngLat);
        return;
      }

      // routes win over zones
      const routeHits = map.getLayer('route-hit')
        ? map.queryRenderedFeatures(boxAround(e.point), { layers: ['route-hit'] })
        : [];
      if (routeHits.length) {
        selectRoute(routeHits[0].properties, e.lngLat);
        return;
      }

      const zoneHits = map.getLayer('zone-hit')
        ? map.queryRenderedFeatures(e.point, { layers: ['zone-hit'] })
        : [];
      if (zoneHits.length) {
        selectZone(zoneHits[0].properties, e.lngLat);
        return;
      }

      clearSelection();
    });

    map.on('mousemove', (e) => {
      const layers = ['route-hit', 'vehicle-points'].filter((id) => map.getLayer(id));
      if (layers.length === 0) return;
      const hits = map.queryRenderedFeatures(boxAround(e.point), { layers });
      map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
    });

    return () => {
      cancelled = true;
      anim = null;
      apiRef.current = null;
      map.remove();
    };
  }, []);

  // React to the dashboard: refetch when refreshKey changes, then highlight the route that changed.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    let stale = false;

    (async () => {
      const refreshed = refreshKey !== lastRefreshKey.current;
      if (refreshed) {
        lastRefreshKey.current = refreshKey;
        await api.refresh(); // wait, so the new legs are on the map before highlighting
      }
      if (stale || selectedRouteId == null) return;
      // a map click already highlighted its own route, so only act on a refresh or a different route
      if (refreshed || selectedRouteId !== api.getCurrent()) api.showExternal(selectedRouteId);
    })();

    return () => {
      stale = true;
    };
  }, [refreshKey, selectedRouteId]);

    // The table asks for a replay. It's a new object on every row click, so the same row can replay again.
    useEffect(() => {
      if (replayRequest) apiRef.current?.replayRoute(replayRequest.id);
    }, [replayRequest]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
