import { geoContains, geoDistance, geoGraticule, geoOrthographic, geoPath } from "../globe/geo.min.js";

const section = document.querySelector("#traveling");
const map = section.querySelector(".travel-map");
const canvas = map.querySelector("canvas");
const panels = section.querySelectorAll(".travel-places");
const countries = Array.from(section.querySelectorAll(".travel-country"), (button, i) => {
  const view = button.dataset.view.split(",").map(Number);
  const panel = panels[i];
  const pin = button.dataset.pin.split(",").map(Number);
  const country = { button, view, pin, panel };
  country.places = Array.from(panel.children, el => ({
    name: el.textContent, lon: +el.dataset.lon, lat: +el.dataset.lat, el, country
  }));
  // A national total doesn't establish a particular city.
  if (!country.places.length) {
    country.places.push({ name: button.firstElementChild.textContent, lon: view[0], lat: view[1], country });
  }
  return country;
});
const places = countries.flatMap(country => country.places);
const overview = [123, 9, 1.06];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
let [lon, lat, scale] = overview;
let active, selected, frame, drag;

const ctx = canvas.getContext("2d");
const globe = geoOrthographic().translate([180, 180]).precision(0.25);
const path = geoPath(globe, ctx);
const grid = geoGraticule().step([15, 15])();
const radius = 153;
let land;
const countryPins = countries.map(country => ({
  name: country.button.firstElementChild.textContent, country,
  lon: country.pin[0], lat: country.pin[1], overview: true
}));

function gradient(x, y, r, stops) {
  const color = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [offset, value] of stops) color.addColorStop(offset, value);
  return color;
}

// Load only the selected country's boundaries. Small countries need a finer
// coastline than the global map at their initial zoom level.
let hoveredRegion;
async function loadRegions(country) {
  const code = country.button.dataset.map;
  if (!code || country.data || country.loading) return;
  country.loading = true;
  try {
    const response = await fetch(new URL(`../globe/${code}.json`, import.meta.url));
    if (!response.ok) throw new Error(response.statusText);
    country.data = await response.json();
    if (country === active) draw();
  } catch (error) {
    console.warn("Region outlines unavailable", error);
  } finally {
    country.loading = false;
  }
}

function drawRegions() {
  if (!active?.data || scale < 2) return;
  ctx.beginPath();
  path(active.data.regions);
  ctx.fillStyle = "#e0eef1";
  ctx.fill();
  ctx.strokeStyle = "#4d7e99";
  ctx.lineWidth = .95;
  ctx.stroke();
  const region = hoveredRegion || (selected && active.data.regions.features.find(
    feature => geoContains(feature, [selected.lon, selected.lat])
  ));
  if (region) {
    ctx.beginPath();
    path(region);
    ctx.fillStyle = "#aad3e2";
    ctx.fill();
    ctx.strokeStyle = "#1c597b";
    ctx.lineWidth = 1.45;
    ctx.stroke();
  }
}

function drawEarth() {
  const zoom = Math.max(1, scale / overview[2]);
  globe.rotate([-lon, -lat]).scale(radius * zoom)
    .clipAngle(Math.asin(1 / zoom) * 180 / Math.PI);

  ctx.clearRect(0, 0, 360, 360);
  ctx.save();
  ctx.beginPath();
  ctx.arc(180, 180, radius, 0, 2 * Math.PI);
  ctx.fillStyle = gradient(120, 98, 250, [
    [0, "#afd6e8"], [.55, "#77accd"], [1, "#2b658f"]
  ]);
  ctx.shadowColor = "rgba(32,77,108,.22)";
  ctx.shadowOffsetY = 12;
  ctx.shadowBlur = 22;
  ctx.fill();
  ctx.clip();
  ctx.shadowColor = "transparent";

  ctx.beginPath();
  path(grid);
  ctx.lineWidth = .6;
  ctx.strokeStyle = "rgba(255,255,255,.35)";
  ctx.stroke();

  ctx.beginPath();
  const coast = active?.data?.coast;
  const useLocal = coast && geoDistance([lon, lat], active.view) + globe.clipAngle() * Math.PI / 180
    < (active.button.dataset.map === "sg" ? .04 : .15);
  path(useLocal ? coast : land);
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(205,243,249,.32)";
  ctx.stroke();
  ctx.fillStyle = gradient(124, 90, 260, [
    [0, "#fffdf4"], [.5, "#efefe2"], [1, "#cfddd7"]
  ]);
  ctx.fill();
  ctx.lineWidth = .75;
  ctx.strokeStyle = "rgba(255,255,251,.85)";
  ctx.stroke();

  ctx.beginPath();
  path(grid);
  ctx.lineWidth = .5;
  ctx.strokeStyle = "rgba(76,111,135,.16)";
  ctx.stroke();

  drawRegions();

  // A soft shadow on the lower limb gives the sphere volume at world scale.
  ctx.globalAlpha = 1 / zoom;
  ctx.fillStyle = gradient(180, 180, radius, [
    [0, "#183d6000"], [.63, "#183d6000"], [.9, "#173b5d24"],
    [.98, "#163e644a"], [1, "#f0faff88"]
  ]);
  ctx.fillRect(0, 0, 360, 360);
  ctx.restore();
}

// Use the same projected positions for rendering and pointer hit testing.
let pins = [];
function projectPins() {
  const visible = [];
  const limit = globe.clipAngle() * Math.PI / 180;
  for (const place of scale < 2 ? countryPins : places) {
    if (active && scale >= 2) {
      if (place.country !== active) continue;
      // A country-only pin would obscure the districts beneath it.
      if (!place.el || place.name === active.button.firstElementChild.textContent) continue;
    }
    const point = [place.lon, place.lat];
    if (geoDistance(point, [lon, lat]) > limit) continue;
    const [x, y] = globe(point);
    const highlighted = place === selected || (place.overview && place.country === active);
    const tall = place.overview || highlighted || place.country.places.length === 1;
    if (!tall) {
      // Combine close cities within one country, keeping their individual names.
      const group = visible.find(pin => !pin.tall && pin.place.country === place.country &&
        Math.hypot(x - pin.x, y - pin.y) < 24);
      if (group) {
        group.members.push(place);
        group.x += (x - group.x) / group.members.length;
        group.y += (y - group.y) / group.members.length;
        continue;
      }
    }
    visible.push({ x, y, place, tall, highlighted, members: [place] });
  }
  return visible.sort((a, b) => Number(a.highlighted) - Number(b.highlighted));
}

function drawPin({ x, y, tall, highlighted, members }) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = highlighted ? "#007b81" : "#043361";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.6;
  if (tall) {
    ctx.shadowColor = "rgba(4,45,82,.35)";
    ctx.shadowOffsetY = 2;
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-2, -3, -7.5, -8, -7.5, -13);
    ctx.arc(0, -13, 7.5, Math.PI, Math.PI * 2);
    ctx.bezierCurveTo(7.5, -8, 2, -3, 0, 0);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -13, 2.8, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
  } else {
    const count = members.length;
    ctx.beginPath();
    ctx.arc(0, 0, count > 1 ? 10 : 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (count > 1) {
      ctx.fillStyle = "white";
      ctx.font = "600 12px system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(count, 0, .5);
    }
  }
  ctx.restore();
}

const label = document.createElement("div");
label.className = "travel-label";
label.hidden = true;
map.append(label);
const zoomOut = map.querySelector('[data-action="out"]');
const zoomIn = map.querySelector('[data-action="in"]');

function maxZoom() {
  return Math.max(9, (active?.view[2] || 1) * 2);
}

function draw() {
  drawEarth();
  pins = projectPins();
  pins.forEach(drawPin);
  zoomOut.disabled = scale <= overview[2];
  zoomIn.disabled = scale >= maxZoom();
}

function nearest(event) {
  const rect = canvas.getBoundingClientRect();
  let hit, best = event.pointerType === "touch" ? 17 : 10;
  for (const pin of pins) {
    const dx = event.clientX - rect.left - pin.x * rect.width / 360;
    const dy = event.clientY - rect.top - pin.y * rect.height / 360;
    const height = pin.tall ? 13 * rect.height / 360 : 0;
    const distance = Math.hypot(dx, dy + clamp(-dy, 0, height));
    if (distance <= best) { hit = pin; best = distance; }
  }
  return hit;
}

function showLabel(pin = pins.find(p => p.highlighted), expand = false) {
  label.hidden = !pin;
  label.classList.toggle("is-group", expand);
  if (!pin) return;
  const { members, place, x, y } = pin;
  if (expand) {
    label.replaceChildren();
    for (const city of members) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = city.name;
      button.onclick = () => focus(city.country, city);
      label.append(button);
    }
  } else {
    label.textContent = members.length > 1 ? members.length + " cities" : place.name;
  }
  const width = canvas.clientWidth;
  const edge = label.offsetWidth / 2 + 2;
  label.style.left = clamp(x * width / 360, edge, width - edge) + "px";
  label.style.top = Math.max(label.offsetHeight + 10, y * width / 360 - (pin.tall ? 16 : 4)) + "px";
}

function inspectRegion(event, pin) {
  if (!active?.data || scale < 2) return false;
  const box = canvas.getBoundingClientRect();
  const x = (event.clientX - box.left) * 360 / box.width;
  const y = (event.clientY - box.top) * 360 / box.height;
  let region;
  if (!pin && Math.hypot(x - 180, y - 180) <= radius) {
    const point = globe.invert([x, y]);
    region = active.data.regions.features.find(f => geoContains(f, point));
  }
  if (hoveredRegion !== region) {
    hoveredRegion = region;
    draw();
  }
  if (!region) return false;
  showLabel({ x, y, place: region.properties, members: [region] });
  return true;
}

function moveTo([x, y, zoom]) {
  hoveredRegion = null;
  cancelAnimationFrame(frame);
  label.hidden = true;
  const start = performance.now();
  const [fromX, fromY, fromZoom] = [lon, lat, scale];
  const delta = x - lon - 360 * Math.round((x - lon) / 360);
  function tick(now) {
    const progress = reduced.matches ? 1 : clamp((now - start) / 520, 0, 1);
    const t = 1 - (1 - progress) ** 3;
    // Pan at the wider end of a zoom transition.
    scale = fromZoom * Math.pow(zoom / fromZoom, t);
    const pan = zoom === fromZoom ? t : (1 / scale - 1 / fromZoom) / (1 / zoom - 1 / fromZoom);
    lon = fromX + delta * pan;
    lat = fromY + (y - fromY) * pan;
    if (progress === 1) scale = zoom;
    draw();
    if (progress < 1) frame = requestAnimationFrame(tick);
    else showLabel();
  }
  frame = requestAnimationFrame(tick);
}

function focus(country, place) {
  if (country && map.getBoundingClientRect().top < 60) {
    section.scrollIntoView({ behavior: reduced.matches ? "instant" : "smooth", block: "start" });
  }
  active = country;
  selected = place;
  if (country) loadRegions(country);
  for (const item of countries) {
    item.button.setAttribute("aria-pressed", item === active);
    item.panel.hidden = item !== active || item.panel.childElementCount < 2;
  }
  for (const item of places) item.el?.setAttribute("aria-pressed", item === selected);
  moveTo(place ? [place.lon, place.lat, Math.max(5, country.view[2])] : country?.view || overview);
}

function rotate(x, y) {
  hoveredRegion = null;
  cancelAnimationFrame(frame);
  lon = x;
  lat = clamp(y, -89, 89);
  draw();
  showLabel();
}

function enableGlobe() {
  draw();
  map.hidden = false;
  section.classList.add("is-ready");
  for (const country of countries) {
    country.button.disabled = false;
    country.button.onclick = () => focus(active === country ? null : country);
    for (const place of country.places) {
      if (place.el) place.el.onclick = () => focus(country, place);
    }
  }
  zoomIn.onclick = () => moveTo([lon, lat, Math.min(maxZoom(), scale * 1.6)]);
  zoomOut.onclick = () => moveTo([lon, lat, Math.max(overview[2], scale / 1.6)]);
  map.querySelector('[data-action="reset"]').onclick = () => focus(null);
  canvas.onkeydown = event => {
    const step = 15 / scale;
    const keys = {
      ArrowLeft: [lon - step, lat], ArrowRight: [lon + step, lat],
      ArrowDown: [lon, lat - step], ArrowUp: [lon, lat + step]
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    rotate(...keys[event.key]);
  };
  let tapped, didDrag;
  canvas.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    cancelAnimationFrame(frame);
    tapped = null;
    didDrag = false;
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, lon, lat };
  };
  canvas.onpointermove = event => {
    if (!event.isPrimary) return;
    if (!drag) {
      if (label.classList.contains("is-group")) return;
      const pin = nearest(event);
      if (!inspectRegion(event, pin)) showLabel(pin);
      return;
    }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!didDrag && Math.hypot(dx, dy) < 4) return;
    didDrag = true;
    const step = 145 / canvas.clientWidth / scale;
    rotate(drag.lon - dx * step, drag.lat + dy * step);
  };
  canvas.onpointerup = event => {
    if (!event.isPrimary || !drag || didDrag) return;
    tapped = nearest(event);
  };
  // Open the menu after click dispatch so a touch cannot also choose a city.
  canvas.onclick = event => {
    if (didDrag) return;
    if (tapped?.members.length > 1) showLabel(tapped, true);
    else if (tapped) focus(tapped.place.country, tapped.place.overview ? null : tapped.place);
    else if (!inspectRegion(event)) showLabel();
    tapped = null;
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onpointerleave = event => {
    if (event.pointerType === "touch") return;
    if (hoveredRegion) {
      hoveredRegion = null;
      draw();
    }
    if (!label.classList.contains("is-group")) showLabel();
  };
  section.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      hoveredRegion = null;
      draw();
      showLabel();
    }
  });
}

// Keep the static preview and country index available if the map cannot load.
if (ctx) {
  ctx.scale(canvas.width / 360, canvas.height / 360);
  fetch(new URL("../globe/land.json", import.meta.url))
    .then(response => {
      if (!response.ok) throw new Error(response.statusText);
      return response.json();
    })
    .then(data => {
      land = data;
      enableGlobe();
    })
    .catch(error => console.warn("Travel map unavailable", error));
}
