/*
  Pure logic for the project explorer: which plants a region, a filter and a
  search show, and how to count them. No page access here, so it can be tested
  with Node (tests/projects.test.cjs) and reused by tools/build_projects.mjs.
  The unit everywhere is the treatment plant: one record is one plant.
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.MFiveProjects = api;
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const EARTH_RADIUS_KM = 6371;
  const VIEWS = Object.freeze({
    india: { label: "India", state: null },
    telangana: { label: "Telangana", state: "Telangana" },
    "andhra-pradesh": { label: "Andhra Pradesh", state: "Andhra Pradesh" },
    hyderabad: { label: "Hyderabad", state: "Telangana" },
  });
  const MAPPED_PRECISIONS = Object.freeze(["site", "locality", "city"]);
  const EMPTY_FILTERS = Object.freeze({ view: "india", type: "", sector: "", query: "" });

  /**
   * Lower case, accents removed, punctuation turned into spaces.
   * @param {unknown} text
   * @returns {string}
   */
  function normalise(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function distanceKm(latitudeA, longitudeA, latitudeB, longitudeB) {
    const toRadians = (degrees) => (degrees * Math.PI) / 180;
    const dLat = toRadians(latitudeB - latitudeA);
    const dLon = toRadians(longitudeB - longitudeA);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRadians(latitudeA)) * Math.cos(toRadians(latitudeB)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
  }

  function isMapped(record) {
    return (
      MAPPED_PRECISIONS.includes(record.precision) &&
      Number.isFinite(record.lat) &&
      Number.isFinite(record.lng)
    );
  }

  /* A region shows only plants that evidence places there. Unknown is not "here". */
  function inView(record, view) {
    if (view === "india") return true;
    if (view === "hyderabad") return record.hyd === true;
    const wanted = VIEWS[view];
    return Boolean(wanted) && record.state === wanted.state;
  }

  function searchText(record) {
    return normalise(
      [record.name, record.listedAs, record.client, record.locality, record.city, record.state, record.sector, record.type, record.process]
        .concat(record.aliases || [])
        .filter(Boolean)
        .join(" ")
    );
  }

  function matchesQuery(record, query) {
    const words = normalise(query).split(" ").filter(Boolean);
    if (words.length === 0) return true;
    const haystack = searchText(record);
    return words.every((word) => haystack.includes(word));
  }

  function filterRecords(records, filters) {
    const wanted = { ...EMPTY_FILTERS, ...filters };
    return records.filter(
      (record) =>
        inView(record, wanted.view) &&
        (wanted.type === "" || record.type === wanted.type) &&
        (wanted.sector === "" || record.sector === wanted.sector) &&
        matchesQuery(record, wanted.query)
    );
  }

  function summarise(records) {
    const mapped = records.filter(isMapped);
    return Object.freeze({
      plants: records.length,
      kld: records.reduce((sum, record) => sum + record.kld, 0),
      mapped: mapped.length,
      exact: mapped.filter((record) => record.precision === "site").length,
      approximate: mapped.filter((record) => record.precision !== "site").length,
      stateOnly: records.filter((record) => record.precision === "state").length,
      unresolved: records.filter((record) => record.precision === "unresolved").length,
    });
  }

  /* One group per pin. Plants that share a place share a pin; nothing is nudged apart. */
  function groupByPlace(records) {
    const groups = new Map();
    for (const record of records.filter(isMapped)) {
      const key = record.placeId || `${record.lat},${record.lng}`;
      const group = groups.get(key) || { placeId: key, lat: record.lat, lng: record.lng, records: [] };
      groups.set(key, { ...group, records: group.records.concat(record) });
    }
    return Array.from(groups.values()).map((group) => ({
      ...group,
      precision: group.records.some((record) => record.precision === "site") ? "site" : group.records[0].precision,
      kld: group.records.reduce((sum, record) => sum + record.kld, 0),
    }));
  }

  function hasActiveFilters(filters) {
    return Boolean(filters.type || filters.sector || normalise(filters.query));
  }

  function plural(count, one, many) {
    return `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;
  }

  /* The sentence under the filters. Counts are plants, never pins. */
  function summaryText(summary, filters, typeLabels) {
    const view = VIEWS[filters.view] || VIEWS.india;
    const parts = [view.label];
    if (filters.type) parts.push(typeLabels[filters.type] || filters.type);
    if (filters.sector) parts.push(filters.sector);
    if (normalise(filters.query)) parts.push(`"${String(filters.query).trim()}"`);
    if (summary.plants === 0) return `No plants match: ${parts.join(", ")}.`;
    const head = `${plural(summary.plants, "plant", "plants")}, ${summary.kld.toLocaleString("en-IN")} KLD listed capacity (${parts.join(", ")}).`;
    const onMap =
      summary.mapped === summary.plants
        ? "All are shown on the map."
        : `${summary.mapped} of ${summary.plants} matching plants are shown on the map.`;
    const off = [];
    if (summary.stateOnly > 0) off.push(`${plural(summary.stateOnly, "has", "have")} a state but no pin`);
    if (summary.unresolved > 0) off.push(`${plural(summary.unresolved, "location is", "locations are")} being verified`);
    return [head, onMap, off.length > 0 ? `${off.join("; ")}.` : ""].filter(Boolean).join(" ");
  }

  function statusLabel(record) {
    if (record.precision === "site") return "Site location";
    if (record.precision === "locality") return record.siteVerified ? "Approximate pin, address on record" : "Approximate: locality";
    if (record.precision === "city") return "Approximate: city only";
    if (record.precision === "state") return "State only, no pin";
    return "Location being verified";
  }

  function placeLine(record) {
    if (record.precision === "unresolved") return "Location being verified";
    const first = record.locality || record.city;
    const second = record.locality && record.city && record.city !== record.locality ? record.city : null;
    return [first, second, record.state].filter(Boolean).join(", ");
  }

  return Object.freeze({
    VIEWS,
    EMPTY_FILTERS,
    normalise,
    distanceKm,
    isMapped,
    inView,
    matchesQuery,
    filterRecords,
    summarise,
    groupByPlace,
    hasActiveFilters,
    summaryText,
    statusLabel,
    placeLine,
  });
});
