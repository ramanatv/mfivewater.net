/*
  Project explorer: region buttons, search, filters, the linked list and the
  detail panel. The list is already in the page as plain HTML, so everything
  here is an upgrade: with scripts off, or if the data file fails to load,
  every plant is still listed.

  The map (Leaflet, in map.js) is loaded only when the section is near the
  screen. If it cannot load, the list and filters carry on without it.
*/
(function () {
  "use strict";

  const api = window.MFiveProjects;
  const root = document.querySelector("[data-explorer]");
  if (!api || !root) return;

  const MAP_FILES = [
    { tag: "link", url: "assets/vendor/leaflet/leaflet.css" },
    { tag: "link", url: "assets/vendor/markercluster/MarkerCluster.css" },
    { tag: "script", url: "assets/vendor/leaflet/leaflet.js" },
    { tag: "script", url: "assets/vendor/markercluster/leaflet.markercluster.js" },
    { tag: "script", url: "assets/js/map.js" },
  ];
  const MAP_LOAD_MARGIN = "700px";
  const SEARCH_PAUSE_MS = 220;
  const NARROW = window.matchMedia("(max-width: 59.99rem)");
  const PRECISION_NOTES = {
    site: "The pin is on the client's own campus. It marks the site, not the exact position of the treatment equipment.",
    locality: "The pin shows the locality, not the plant itself.",
    city: "Only the city is confirmed, so the pin shows the city.",
    state: "Only the state is confirmed, so this plant has no pin.",
    unresolved: "This plant has no pin yet. Its location is being verified, so the map does not move.",
  };

  const find = (selector) => root.querySelector(selector);
  const findAll = (selector) => Array.from(root.querySelectorAll(selector));
  const parts = {
    controls: find("[data-controls]"),
    form: find("[data-filters]"),
    summary: find("[data-summary]"),
    body: find("[data-body]"),
    mapBox: find("[data-map]"),
    mapStatus: find("[data-map-status]"),
    list: find("[data-list]"),
    empty: find("[data-empty]"),
    detail: find("[data-detail]"),
  };

  let data = null;
  let byId = new Map();
  let state = Object.freeze({ filters: api.EMPTY_FILTERS, selectedId: null, pane: "list" });
  let map = null;
  let mapRequested = false;
  // What had focus when the detail panel opened, so Close can hand focus back.
  let returnFocusTo = null;
  let searchTimer = 0;

  /** @returns {HTMLElement} */
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function button(className, text, onClick) {
    const node = element("button", className, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  const visible = () => api.filterRecords(data.records, state.filters);
  const capacityText = (record) => `${record.kld.toLocaleString("en-IN")} KLD${record.asWritten ? ` (written as ${record.asWritten} on the list)` : ""}`;

  /* ---------- Rendering ---------- */

  function render() {
    const shown = visible();
    const shownIds = new Set(shown.map((record) => record.id));
    for (const row of findAll(".plant")) row.hidden = !shownIds.has(row.dataset.id);
    parts.empty.hidden = shown.length > 0;
    parts.list.hidden = shown.length === 0;
    parts.summary.textContent = api.summaryText(api.summarise(shown), state.filters, data.types);
    for (const clear of findAll("[data-clear]")) clear.disabled = !api.hasActiveFilters(state.filters);
    for (const view of findAll("[data-view]")) view.setAttribute("aria-pressed", String(view.dataset.view === state.filters.view));
    if (state.selectedId && !shownIds.has(state.selectedId)) clearSelection();
    if (map) map.show(shown, state.filters.view);
  }

  function setFilters(patch) {
    state = Object.freeze({ ...state, filters: Object.freeze({ ...state.filters, ...patch }) });
    render();
  }

  function markSelectedRow(id) {
    for (const row of findAll(".plant")) {
      if (row.dataset.id === id) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
  }

  function fact(list, term, value) {
    if (!value) return;
    list.append(element("dt", "", term), element("dd", "", value));
  }

  function detailHead(title) {
    const head = element("div", "detail__head");
    head.append(element("h3", "", title), button("link-button", "Close", () => clearSelection(true)));
    return head;
  }

  function statusLine(record) {
    const line = element("p", "detail__status");
    line.append(element("span", `plant__place plant__place--${record.precision}`), element("span", "", api.statusLabel(record)));
    return line;
  }

  /* Opening the panel moves focus into it, so keyboard and screen reader users land on what opened. */
  function showDetail(nodes) {
    const active = document.activeElement;
    if (active && root.contains(active) && !parts.detail.contains(active)) returnFocusTo = active;
    parts.detail.replaceChildren(...nodes);
    parts.detail.classList.add("detail--open");
    parts.detail.focus({ preventScroll: true });
  }

  function renderRecord(record) {
    const facts = element("dl", "detail__facts");
    fact(facts, "Plant type", data.types[record.type]);
    fact(facts, "Process", record.process);
    fact(facts, "Design capacity", capacityText(record));
    fact(facts, "Industry", record.sector);
    fact(facts, "Place", api.placeLine(record));
    fact(facts, "Address on record", record.address);
    fact(facts, "Listed as", record.listedAs);

    const place = record.placeId ? data.places[record.placeId] : null;
    const note = [PRECISION_NOTES[record.precision], place && place.note].filter(Boolean).join(" ");
    const nodes = [detailHead(record.name), statusLine(record), facts, element("p", "detail__note", note)];

    if (record.image) {
      const photo = element("img");
      Object.assign(photo, { src: record.image.src, width: record.image.width, height: record.image.height, alt: record.image.alt, loading: "lazy" });
      nodes.push(photo);
    }
    const others = visible().filter((other) => other.placeId && other.placeId === record.placeId && other.id !== record.id);
    if (others.length > 0) nodes.push(element("p", "detail__note", "Other listed plants at this pin:"), plantButtons(others));
    if (api.isMapped(record) && NARROW.matches && state.pane !== "map" && !root.classList.contains("explorer--no-map")) {
      const actions = element("div", "detail__actions");
      actions.append(button("button button--ghost button--compact", "Show on map", () => { setPane("map"); revealOnMap(record); }));
      nodes.push(actions);
    }
    showDetail(nodes);
  }

  function plantButtons(records) {
    const list = element("ul", "detail__plants");
    for (const record of records) {
      const item = element("li");
      item.append(button("link-button", record.name, () => select(record.id, "detail")), element("span", "", `${record.type}, ${capacityText(record)}`));
      list.append(item);
    }
    return list;
  }

  /* Several plants share this pin: list every one of them. */
  function renderGroup(group) {
    const place = data.places[group.placeId] || { label: "This pin", kind: group.precision };
    const title = place.kind === "city" ? `${place.label}: locality not confirmed` : place.label;
    const count = `${group.records.length} listed plants at this pin, ${group.kld.toLocaleString("en-IN")} KLD together.`;
    const note = [PRECISION_NOTES[group.precision], place.note].filter(Boolean).join(" ");
    markSelectedRow(null);
    state = Object.freeze({ ...state, selectedId: null });
    showDetail([detailHead(title), statusLine(group.records[0]), element("p", "", count), plantButtons(group.records), element("p", "detail__note", note)]);
  }

  /** @param {boolean} [handFocusBack] true when the visitor closed the panel themselves */
  function clearSelection(handFocusBack) {
    if (handFocusBack === true) {
      const target = returnFocusTo && returnFocusTo.isConnected && returnFocusTo.offsetParent !== null ? returnFocusTo : find("[data-view]");
      target.focus({ preventScroll: true });
    }
    returnFocusTo = null;
    state = Object.freeze({ ...state, selectedId: null });
    markSelectedRow(null);
    parts.detail.classList.remove("detail--open");
    parts.detail.replaceChildren(element("p", "detail__hint", "Choose a plant in the list, or a marker on the map, to see its details here."));
    if (map) map.highlight(null);
  }

  /* ---------- Selection ---------- */

  /* On a narrow screen the map is out of sight while the list is shown, and cannot be moved then. */
  const isMapShown = () => !NARROW.matches || state.pane === "map";

  function revealOnMap(record) {
    if (!map || !api.isMapped(record)) return;
    if (isMapShown()) map.reveal(record.placeId);
    else map.highlight(record.placeId);
  }

  /** @param {string} id @param {"list" | "map" | "detail"} source */
  function select(id, source) {
    const record = byId.get(id);
    if (!record) return;
    state = Object.freeze({ ...state, selectedId: id });
    markSelectedRow(id);
    renderRecord(record);
    if (source === "map") {
      const row = find(`.plant[data-id="${CSS.escape(id)}"]`);
      if (row && !NARROW.matches) row.scrollIntoView({ block: "nearest" });
      if (map) map.highlight(record.placeId);
    } else if (map) {
      if (api.isMapped(record)) revealOnMap(record);
      else map.highlight(null);
    }
  }

  function onMapSelect(group) {
    if (group.records.length === 1) select(group.records[0].id, "map");
    else {
      renderGroup(group);
      if (map) map.highlight(group.placeId);
    }
  }

  /* ---------- Map loading ---------- */

  function loadFile(file) {
    return new Promise((resolve, reject) => {
      const node = document.createElement(file.tag);
      if (file.tag === "link") Object.assign(node, { rel: "stylesheet", href: file.url });
      else Object.assign(node, { src: file.url, async: false });
      node.addEventListener("load", resolve, { once: true });
      node.addEventListener("error", () => reject(new Error(`could not load ${file.url}`)), { once: true });
      document.head.append(node);
    });
  }

  async function loadMap() {
    if (mapRequested) return;
    mapRequested = true;
    parts.mapStatus.textContent = "Loading the map.";
    try {
      for (const file of MAP_FILES) await loadFile(file);
      map = await window.MFiveMap.create({
        container: parts.mapBox,
        records: data.records,
        places: data.places,
        hyderabad: data.meta.hyderabad,
        onSelect: onMapSelect,
        onNotice: (text) => { parts.mapStatus.textContent = text; },
      });
      parts.mapStatus.textContent = "";
      map.show(visible(), state.filters.view);
    } catch (error) {
      map = null;
      root.classList.add("explorer--no-map");
      parts.mapStatus.textContent = "The map could not load. Every plant is still in the list, and the search and filters work.";
      setPane("list");
    }
  }

  function setPane(pane) {
    state = Object.freeze({ ...state, pane });
    parts.body.dataset.paneShown = pane;
    for (const paneButton of findAll("[data-pane]")) paneButton.setAttribute("aria-pressed", String(paneButton.dataset.pane === pane));
    if (pane === "map") {
      loadMap();
      if (map) map.resize();
    }
  }

  /* ---------- Start-up ---------- */

  function upgradeRows() {
    for (const row of findAll(".plant")) {
      const name = row.querySelector(".plant__name");
      const pick = button("plant__select", name.textContent, () => select(row.dataset.id, "list"));
      name.replaceChildren(pick);
    }
  }

  function readForm() {
    const form = new FormData(parts.form);
    return { query: String(form.get("query") || ""), type: String(form.get("type") || ""), sector: String(form.get("sector") || "") };
  }

  function bindControls() {
    // Typing waits for a short pause, so the count is not announced on every keystroke.
    parts.form.addEventListener("input", (event) => {
      window.clearTimeout(searchTimer);
      if (event.target.name === "query") searchTimer = window.setTimeout(() => setFilters(readForm()), SEARCH_PAUSE_MS);
      else setFilters(readForm());
    });
    parts.form.addEventListener("submit", (event) => event.preventDefault());
    for (const clear of findAll("[data-clear]")) {
      clear.addEventListener("click", (event) => {
        event.preventDefault();
        window.clearTimeout(searchTimer);
        parts.form.reset();
        setFilters({ query: "", type: "", sector: "" });
      });
    }
    for (const view of findAll("[data-view]")) view.addEventListener("click", () => setFilters({ view: view.dataset.view }));
    for (const paneButton of findAll("[data-pane]")) paneButton.addEventListener("click", () => setPane(paneButton.dataset.pane));
    NARROW.addEventListener("change", () => { if (map) map.resize(); });
  }

  function watchForMap() {
    if (!("IntersectionObserver" in window)) {
      loadMap();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        loadMap();
      }
    }, { rootMargin: MAP_LOAD_MARGIN });
    observer.observe(root);
  }

  async function start() {
    try {
      const response = await fetch(root.dataset.src);
      if (!response.ok) throw new Error(`status ${response.status}`);
      data = await response.json();
    } catch (error) {
      parts.mapStatus.textContent = "The map and filters could not load. Every plant is in the list.";
      return;
    }
    byId = new Map(data.records.map((record) => [record.id, record]));
    upgradeRows();
    bindControls();
    parts.controls.hidden = false;
    parts.detail.hidden = false;
    root.classList.add("explorer--ready");
    parts.mapStatus.textContent = "The map loads as you reach this section.";
    render();
    watchForMap();
  }

  start();
})();
