(function () {
  'use strict';

  // =========================================================================
  // 1. GEOGRAPHIC FRAME & VERBATIM KYPPI + MODERN NAVIGATION SITES
  // =========================================================================
  const METERS_PER_UNIT = 100; // 1 scene unit = 100 m

  // Dynamic terrain state (starts with 20x20 km synthetic preview; updates to exact MML bounds on load)
  const terrain = {
    isRealMML: false,
    hasRiverMask: false,
    bounds: {
      eMin: 224000,
      eMax: 244000,
      nMin: 6794000,
      nMax: 6814000
    },
    gridW: 200,
    gridH: 200,
    worldW: 200,
    worldH: 200,
    totalAreaKm2: 400,
    minElev: 8.0,
    maxElev: 72.0,
    heightGrid: new Float32Array(200 * 200)
  };

  function syncTerrainDimensions() {
    const spanE = terrain.bounds.eMax - terrain.bounds.eMin;
    const spanN = terrain.bounds.nMax - terrain.bounds.nMin;
    terrain.worldW = spanE / METERS_PER_UNIT;
    terrain.worldH = spanN / METERS_PER_UNIT;
    terrain.totalAreaKm2 = (spanE / 1000) * (spanN / 1000);
  }

  // Modern navigation landmarks (Kokemäenjoki on the straight river channel in the NE corner)
  const MODERN_PLACES = [
    { name: 'Harjavalta', e: 235400, n: 6805500 },
    { name: 'Nakkila', e: 227400, n: 6811200 },
    { name: 'Kokemäenjoki', e: 240020, n: 6808510 },
    { name: 'Hiittenharju', e: 239800, n: 6805200 }
  ];

  let KYPPI_SITES = [];

  function parseSites(text, bounds) {
    const sites = JSON.parse(text);
    const ids = new Set();
    check(Array.isArray(sites) && sites.length <= 500, 'Invalid sites.json.');
    for (const site of sites) {
      check(site && Number.isSafeInteger(site.id) && site.id > 0 && !ids.has(site.id) &&
        [site.name, site.period, site.ref].every(v => typeof v === 'string' && v.trim() && v.length <= 300) &&
        Number.isFinite(site.e) && site.e >= bounds.eMin && site.e <= bounds.eMax &&
        Number.isFinite(site.n) && site.n >= bounds.nMin && site.n <= bounds.nMax &&
        typeof site.url === 'string' &&
        /^https:\/\/www\.kyppi\.fi\/palveluikkuna\/mjreki\/read\/asp\/r_kohde_det\.aspx\?KOHDE_ID=[0-9]{1,16}$/.test(site.url),
        'Invalid site record in sites.json.');
      ids.add(site.id);
    }
    return sites;
  }

  function getPeriodColorHex(period) {
    if (period === 'Pyheensilta') return '#b84a2f';
    if (period === 'Pyheensilta ja Kiukainen') return '#7d498d';
    if (period === 'Kiukainen') return '#0f5c6e';
    return '#7f796f';
  }

  // ETRS-TM35FIN <-> Three.js world (X = East, Z = -North)
  function enToWorld(e, n) {
    const u = (e - terrain.bounds.eMin) / (terrain.bounds.eMax - terrain.bounds.eMin);
    const v = (n - terrain.bounds.nMin) / (terrain.bounds.nMax - terrain.bounds.nMin);
    return {
      x: (u - 0.5) * terrain.worldW,
      z: (0.5 - v) * terrain.worldH,
      u,
      v
    };
  }

  function worldToEN(x, z) {
    const u = x / terrain.worldW + 0.5;
    const v = 0.5 - z / terrain.worldH;
    return {
      e: terrain.bounds.eMin + u * (terrain.bounds.eMax - terrain.bounds.eMin),
      n: terrain.bounds.nMin + v * (terrain.bounds.nMax - terrain.bounds.nMin),
      u,
      v
    };
  }

  function isInsideBounds(u, v) {
    return u >= 0 && u <= 1 && v >= 0 && v <= 1;
  }

  // =========================================================================
  // 2. PLACEHOLDER WATER CURVE & HARDENED MML TERRAIN LOADING
  // =========================================================================
  function getPlaceholderSeaLevel(yr) {
    const t = Math.max(0, Math.min(1, (yr - (-3500)) / 2000));
    return 49.5 - 26.5 * Math.pow(t, 0.92);
  }

  function getPlaceholderTilt(u, v, yr) {
    const t = Math.max(0, Math.min(1, (yr - (-3500)) / 2000));
    const ageFactor = 1.0 - t;
    const nwFactor = (1.0 - u) * 0.55 + v * 0.45;
    return ageFactor * (2.2 + nwFactor * 3.8);
  }

  function getStageMetadata(yr) {
    if (yr <= -3100) {
      return {
        stage: 'Late Comb Ware / Early Pyheensilta',
        desc: 'High Litorina Sea covers most of the valley, leaving only the highest esker crests and inland hills as outer archipelago islands.'
      };
    }
    if (yr <= -2650) {
      return {
        stage: 'Pyheensilta Phase',
        desc: 'Post-glacial rebound exposes larger sandy ridges along Hiittenharju while broad marine channels extend deep inland.'
      };
    }
    if (yr <= -2150) {
      return {
        stage: 'Early Kiukainen',
        desc: 'Retreating Litorina Sea forms a sheltered archipelago and estuary along the Kokemäenjoki corridor.'
      };
    }
    if (yr <= -1750) {
      return {
        stage: 'Late Kiukainen Estuary',
        desc: 'Former islands merge into peninsulas as the coastline shifts steadily westward toward the modern Nakkila–Pori corridor.'
      };
    }
    return {
      stage: 'Early Bronze Age Transition',
      desc: 'The sheltered sea bay narrows into a river-mouth landscape as continued uplift lifts the Harjavalta basin well above sea level.'
    };
  }

  function sampleSyntheticElevation(u, v) {
    let h = 16.0 + u * 26.0 + (1.0 - v) * 8.0;

    // Kokemäenjoki valley running roughly SE -> NW
    const valleyCenterV = 0.62 + (0.5 - u) * 0.42;
    const dValley = Math.abs(v - valleyCenterV);
    h -= 13.5 * Math.exp(-(dValley * dValley) / 0.014);

    // Hiittenharju / Harjavalta esker ridge
    const eskerCenterV = 0.50 + (0.5 - u) * 0.36;
    const dEsker = Math.abs(v - eskerCenterV);
    const eskerWeight = Math.max(0, Math.min(1, (u - 0.18) / 0.65));
    h += 22.0 * eskerWeight * Math.exp(-(dEsker * dEsker) / 0.0085);

    // Natural hills & skerries
    h += 4.2 * Math.sin(u * 14.0 + 0.5) * Math.cos(v * 11.0 - 0.3);
    h += 2.6 * Math.sin((u + v) * 23.0) * Math.sin((u - v) * 19.0);
    h += 1.4 * Math.cos(u * 41.0 - v * 37.0);

    return Math.max(8.0, Math.min(72.0, h));
  }

  function buildSyntheticTerrainData() {
    terrain.isRealMML = false;
    terrain.hasRiverMask = false;
    terrain.bounds = { eMin: 224000, eMax: 244000, nMin: 6794000, nMax: 6814000 };
    terrain.gridW = 200;
    terrain.gridH = 200;
    terrain.minElev = 8.0;
    terrain.maxElev = 72.0;
    terrain.heightGrid = new Float32Array(terrain.gridW * terrain.gridH);
    syncTerrainDimensions();

    for (let j = 0; j < terrain.gridH; j++) {
      const v = 1.0 - j / (terrain.gridH - 1);
      for (let i = 0; i < terrain.gridW; i++) {
        const u = i / (terrain.gridW - 1);
        terrain.heightGrid[j * terrain.gridW + i] = sampleSyntheticElevation(u, v);
      }
    }
  }

  function sampleHeightGrid(u, v) {
    // MML bounds mark cell edges; synthetic samples sit at grid endpoints.
    const half = terrain.isRealMML ? 0.5 : 0;
    const x = terrain.gridW - 1;
    const y = terrain.gridH - 1;
    const fx = Math.max(0, Math.min(x, u * (x + 2 * half) - half));
    const fy = Math.max(0, Math.min(y, (1 - v) * (y + 2 * half) - half));
    const ix = Math.min(terrain.gridW - 2, Math.floor(fx));
    const iy = Math.min(terrain.gridH - 2, Math.floor(fy));
    const tx = fx - ix;
    const ty = fy - iy;

    const g = terrain.heightGrid;
    const w = terrain.gridW;
    const h00 = g[iy * w + ix];
    const h10 = g[iy * w + ix + 1];
    const h01 = g[(iy + 1) * w + ix];
    const h11 = g[(iy + 1) * w + ix + 1];
    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    return h0 + (h1 - h0) * ty;
  }

  function metersToSceneY(meters) {
    return (meters / METERS_PER_UNIT) * state.exaggeration;
  }

  // Allowed archive entries and strict byte limits
  const limits = new Map([
    ['terrain.json', 65536],
    ['sites.json', 256 << 10],
    ['ground.gz', 12 << 20],
    ['light-basin.webp', 12 << 20],
    ['light-basin-small.webp', 12 << 20],
    ['rivers.gz', 4 << 20]
  ]);

  function check(ok, message) {
    if (!ok) throw new Error(message || 'Invalid terrain archive.');
  }

  // Enforce hard byte limits as stream chunks arrive (blocks zip/gzip bombs)
  async function bounded(stream, limit) {
    const reader = stream.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('Terrain file exceeds its size limit.');
      }
      chunks.push(value);
    }
    return new Blob(chunks);
  }

  function loadImageAsTexture(url) {
    return new Promise((resolve, reject) => {
      const loader = new THREE.TextureLoader();
      loader.load(
        url,
        (tex) => {
          tex.flipY = false;
          tex.magFilter = THREE.LinearFilter;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.needsUpdate = true;
          resolve(tex);
        },
        undefined,
        () => reject(new Error('Failed to load lighting texture.'))
      );
    });
  }

  async function loadTerrain(read, readOptional, small, current) {
    const meta = JSON.parse(await (await read('terrain.json')).text());
    check(meta && meta.grid && meta.bounds, 'Malformed terrain.json.');
    const { width: w, height: h, minElevM: minE, maxElevM: maxE, cellSizeM: cell } = meta.grid;
    const { eMin, eMax, nMin, nMax } = meta.bounds;
    const maxTex = Math.min(4096, renderer.capabilities.maxTextureSize);

    check(
      meta.crs === 'EPSG:3067' &&
      meta.grid.encoding === 'uint16-le-gzip' &&
      [w, h].every((n) => Number.isInteger(n) && n >= 2 && n <= maxTex) &&
      w * h <= 5000000 &&
      [10, 20].includes(cell) &&
      [minE, maxE, eMin, eMax, nMin, nMax].every(Number.isFinite) &&
      minE >= -1000 && minE <= maxE && maxE <= 10000 &&
      Math.abs((eMax - eMin) - w * cell) < 0.02 &&
      Math.abs((nMax - nMin) - h * cell) < 0.02,
      'Invalid terrain dimensions, bounds or encoding.'
    );

    const siteFile = await readOptional('sites.json');
    const sites = siteFile ? parseSites(await siteFile.text(), meta.bounds) : [];
    const ground = await read('ground.gz');
    check(typeof DecompressionStream !== 'undefined', 'Browser lacks gzip support.');
    const raw = await bounded(ground.stream().pipeThrough(new DecompressionStream('gzip')), 2 * w * h);
    check(raw.size === 2 * w * h, 'ground.gz size mismatch.');

    const light = await read(small ? 'light-basin-small.webp' : 'light-basin.webp');
    // Pillow exports lossy single-frame VP8 WebP. Verify dimensions before decoding.
    const header = new DataView(await light.slice(0, 30).arrayBuffer());
    const factor = small ? 1 : cell / 10;
    check(
      header.byteLength === 30 &&
      header.getUint32(0) === 0x52494646 &&
      header.getUint32(8) === 0x57454250 &&
      header.getUint32(12) === 0x56503820 &&
      (header.getUint16(26, true) & 16383) === w * factor &&
      (header.getUint16(28, true) & 16383) === h * factor &&
      Math.max(w, h) * factor <= maxTex,
      'Unexpected lighting format or dimensions.'
    );

    // Optional modern river mask (1 byte/cell or 1 bit/cell gzipped)
    let riverBytes = null;
    const riverBlob = await readOptional('rivers.gz');
    if (riverBlob) {
      const packedLen = Math.ceil((w * h) / 8);
      const rawRiver = await bounded(riverBlob.stream().pipeThrough(new DecompressionStream('gzip')), w * h);
      const buf = new Uint8Array(await rawRiver.arrayBuffer());
      if (buf.length === w * h) {
        riverBytes = buf;
      } else if (buf.length === packedLen) {
        riverBytes = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) {
          riverBytes[i] = (buf[i >> 3] & (1 << (i & 7))) ? 255 : 0;
        }
      }
    }

    if (!current()) return;
    const bytes = new Uint8Array(await raw.arrayBuffer());
    const url = URL.createObjectURL(new Blob([light], { type: 'image/webp' }));
    let lightTex;
    try {
      lightTex = await loadImageAsTexture(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    if (!current()) {
      lightTex.dispose();
      return;
    }

    const span = Math.max(maxE - minE, 1e-6);
    const floats = new Float32Array(w * h);
    for (let i = 0; i < floats.length; i++) {
      floats[i] = minE + ((bytes[2 * i] + 256 * bytes[2 * i + 1]) * span) / 65535;
    }

    KYPPI_SITES = sites;
    terrain.isRealMML = true;
    terrain.hasRiverMask = Boolean(riverBytes);
    terrain.bounds = { eMin, eMax, nMin, nMax };
    terrain.gridW = w;
    terrain.gridH = h;
    terrain.minElev = minE;
    terrain.maxElev = maxE;
    terrain.heightGrid = floats;
    syncTerrainDimensions();

    const meshSpacingM = rebuildSceneMeshes(lightTex, bytes, riverBytes);
    document.getElementById('river-wrap').classList.toggle('hidden', !terrain.hasRiverMask);

    const kmW = ((terrain.bounds.eMax - terrain.bounds.eMin) / 1000).toFixed(1);
    const kmH = ((terrain.bounds.nMax - terrain.bounds.nMin) / 1000).toFixed(1);
    document.getElementById('data-status').textContent =
      'MML ' + cell + ' m GPU · ' + meshSpacingM + ' m mesh' +
      (riverBytes ? ' · river' : '') + ' (' + kmW + ' × ' + kmH + ' km)' + (sites.length ? '' : ' · No sites loaded');
    document.getElementById('data-status').className = 'status-ok';
    document.getElementById('data-footnote').textContent =
      'Elevation (' + minE.toFixed(1) + '–' + maxE.toFixed(1) + ' m N2000)' +
      (riverBytes ? ' & modern river' : '') +
      ': Maanmittauslaitos (12/2026, CC BY 4.0). Sites: Museovirasto Kyppi (CC BY 4.0). Placeholder sea-level curve (GLARE pending).';
  }

  // A newer manual selection takes precedence over a pending automatic load.
  let loadId = 0;
  async function loadMML(files) {
    const id = ++loadId;
    const isAuto = !files;
    const status = document.getElementById('data-status');
    const current = () => id === loadId;
    if (!isAuto) {
      status.textContent = 'Loading MML terrain…';
      status.className = 'status-muted';
    }
    try {
      const local = new Map();
      if (files) {
        if (files.length === 1 && /[.]zip$/i.test(files[0].name)) {
          check(files[0].size <= 32 << 20, 'ZIP exceeds 32 MiB.');
          files = await extractZipToFiles(await files[0].arrayBuffer());
        }
        for (const f of files) {
          check(
            limits.has(f.name) && !local.has(f.name) && f.size <= limits.get(f.name),
            'Unexpected, duplicate or oversized file.'
          );
          local.set(f.name, f);
        }
      }

      async function read(name) {
        if (files) {
          check(local.has(name), 'Missing ' + name);
          return local.get(name);
        }
        const res = await fetch('./data/' + name, { redirect: 'error' });
        check(res.ok, name + ' unavailable (HTTP ' + res.status + ')');
        return bounded(res.body, limits.get(name));
      }

      async function readOptional(name) {
        if (files) {
          return local.has(name) ? local.get(name) : null;
        }
        try {
          const res = await fetch('./data/' + name, { redirect: 'error' });
          if (!res.ok) return null;
          return bounded(res.body, limits.get(name));
        } catch (_err) {
          return null;
        }
      }

      const small = files
        ? local.has('light-basin-small.webp') && (window.innerWidth < 768 || !local.has('light-basin.webp'))
        : window.innerWidth < 768;

      if (current()) await loadTerrain(read, readOptional, small, current);
    } catch (err) {
      if (!current()) return;

      status.textContent = 'Load failed: ' + err.message +
        (terrain.isRealMML ? ' Previous terrain retained.' : ' Showing synthetic preview.');
      status.className = 'status-error';
    }
  }

  async function extractZipToFiles(zipBuffer) {
    const view = new DataView(zipBuffer);
    const bytes = new Uint8Array(zipBuffer);
    const minEocd = Math.max(0, bytes.length - 65557);
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= minEocd; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error('Invalid .zip file (missing central directory).');
    }

    const entryCount = view.getUint16(eocdOffset + 10, true);
    check(entryCount >= 3 && entryCount <= 7 && view.getUint32(eocdOffset + 4, true) === 0);
    let pos = view.getUint32(eocdOffset + 16, true);
    const directory = pos;
    check(directory + view.getUint32(eocdOffset + 12, true) === eocdOffset);
    const seen = new Set();
    const decoder = new TextDecoder('utf-8');
    const extracted = [];

    for (let i = 0; i < entryCount; i++) {
      check(pos + 46 <= eocdOffset && view.getUint32(pos, true) === 0x02014b50);
      check(!(view.getUint16(pos + 8, true) & 1), 'Encrypted ZIP unsupported.');
      const size = view.getUint32(pos + 24, true);
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localOffset = view.getUint32(pos + 42, true);
      const fullName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      check(pos <= eocdOffset);
      if (fullName === 'data/' && size === 0) continue;
      const name = fullName.replace(/^data[/]/, '');
      check(
        limits.has(name) && !seen.has(name) && size > 0 && size <= limits.get(name),
        'Unexpected, duplicate or oversized ZIP entry.'
      );
      seen.add(name);
      check(
        localOffset + 30 <= directory &&
        view.getUint32(localOffset, true) === 0x04034b50 &&
        view.getUint16(localOffset + 8, true) === method &&
        (method === 0 || method === 8)
      );
      const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
      check(start + compSize <= directory && (method !== 0 || compSize === size));
      let data = new Blob([bytes.subarray(start, start + compSize)]);
      if (method === 8) {
        data = await bounded(data.stream().pipeThrough(new DecompressionStream('deflate-raw')), size);
      }
      check(data.size === size);
      extracted.push(new File([data], name));
    }
    check(pos === eocdOffset);
    return extracted;
  }

  function bakeLightingTexture() {
    const w = terrain.gridW;
    const h = terrain.gridH;
    const g = terrain.heightGrid;
    const data = new Uint8Array(w * h * 4);
    const cellMeters = (terrain.bounds.eMax - terrain.bounds.eMin) / (w - 1);
    const sunDir = new THREE.Vector3(-0.62, 0.54, -0.57).normalize();

    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const idx = j * w + i;
        const hC = g[idx];
        const hL = g[j * w + Math.max(0, i - 1)];
        const hR = g[j * w + Math.min(w - 1, i + 1)];
        const hU = g[Math.max(0, j - 1) * w + i];
        const hD = g[Math.min(h - 1, j + 1) * w + i];

        const slopeScale = 6.5;
        const dzdx = ((hR - hL) * slopeScale) / (2 * cellMeters);
        const dzdy = ((hD - hU) * slopeScale) / (2 * cellMeters);
        const normal = new THREE.Vector3(-dzdx, 1.0, -dzdy).normalize();
        const ndotl = Math.max(0.0, normal.dot(sunDir));

        let avgNeighbor = 0;
        let count = 0;
        const radii = [2, 5, 10];
        for (let r = 0; r < radii.length; r++) {
          const rad = radii[r];
          const dirs = [[-rad, 0], [rad, 0], [0, -rad], [0, rad], [-rad, -rad], [rad, rad]];
          for (let d = 0; d < dirs.length; d++) {
            const ni = Math.max(0, Math.min(w - 1, i + dirs[d][0]));
            const nj = Math.max(0, Math.min(h - 1, j + dirs[d][1]));
            avgNeighbor += g[nj * w + ni];
            count++;
          }
        }
        avgNeighbor /= count;
        const ao = Math.max(0.55, Math.min(1.08, 0.92 + (hC - avgNeighbor) * 0.022));
        const shade = Math.max(0.25, Math.min(1.0, (0.38 + 0.62 * ndotl) * ao));

        const p = idx * 4;
        data[p] = Math.round(shade * 255);
        data[p + 1] = Math.round(ao * 235);
        data[p + 2] = Math.round(ndotl * 255);
        data[p + 3] = 255;
      }
    }

    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  }

  // =========================================================================
  // 3. APPLICATION STATE
  // =========================================================================
  const state = {
    year: -2500,          // -3500 to -1500
    view: 'coast',        // 'coast' | 'terrain' | 'uplift' | 'deeptime'
    exaggeration: 6.0,    // 5x to 8x
    showShorelines: true,
    showRiver: true,
    showLabels: true,
    showSiteNames: false, // Off by default so map stays uncluttered
    cutaway: false,
    playing: false,
    selectedSite: null,
    inspectPoint: null
  };

  // =========================================================================
  // 4. THREE.JS SCENE, SHADERS, AND GEOMETRY
  // =========================================================================
  let renderer, scene, camera;
  let terrainMesh, terrainMat, waterMesh, waterMat;
  let upliftGroup, upliftSheetMesh, upliftLines;
  let deepTimeGroup, deepTimeLayers = [];
  let sitesGroup, sitePinMeshes = [];
  let inspectPoleGroup;
  let labelElements = [];
  const clock = new THREE.Clock();

  const camCtrl = {
    target: new THREE.Vector3(0, 2, 0),
    spherical: { radius: 225, theta: -0.45, phi: 0.96 },
    defaultTarget: new THREE.Vector3(0, 2, 0),
    defaultSpherical: { radius: 225, theta: -0.45, phi: 0.96 },
    isDragging: false,
    dragButton: 0,
    dragMoved: false,
    prevX: 0,
    prevY: 0,
    pinchDist: 0
  };

  function updateCameraTransform() {
    const s = camCtrl.spherical;
    s.phi = Math.max(0.22, Math.min(Math.PI / 2 - 0.06, s.phi));
    s.radius = Math.max(45, Math.min(440, s.radius));

    const sinPhi = Math.sin(s.phi);
    camera.position.set(
      camCtrl.target.x + s.radius * sinPhi * Math.sin(s.theta),
      camCtrl.target.y + s.radius * Math.cos(s.phi),
      camCtrl.target.z + s.radius * sinPhi * Math.cos(s.theta)
    );
    camera.lookAt(camCtrl.target);

    const needle = document.getElementById('compass-needle');
    if (needle) {
      const deg = (s.theta * 180) / Math.PI;
      needle.style.transform = 'rotate(' + deg.toFixed(1) + 'deg)';
    }
  }

  // Pack 16-bit elevation bytes into RGBAFormat (WebGL1 & WebGL2 safe in Three.js r128)
  // Uses NearestFilter + manual 4-tap bilinear in GLSL to prevent 8-bit carry banding.
  function createElevationTexture(bytes) {
    const { gridW: w, gridH: h, heightGrid: g, minElev, maxElev } = terrain;
    const rgba = new Uint8Array(4 * w * h);
    if (bytes) {
      for (let i = 0; i < w * h; i++) {
        rgba[4 * i] = bytes[2 * i];
        rgba[4 * i + 1] = bytes[2 * i + 1];
        rgba[4 * i + 2] = 0;
        rgba[4 * i + 3] = 255;
      }
    } else {
      const span = Math.max(maxElev - minElev, 1e-6);
      for (let i = 0; i < w * h; i++) {
        const q = Math.max(0, Math.min(65535, Math.round(((g[i] - minElev) / span) * 65535)));
        rgba[4 * i] = q & 255;
        rgba[4 * i + 1] = q >> 8;
        rgba[4 * i + 2] = 0;
        rgba[4 * i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  }

  function createRiverTexture(riverBytes) {
    const w = riverBytes ? terrain.gridW : 1;
    const h = riverBytes ? terrain.gridH : 1;
    const rgba = new Uint8Array(4 * w * h);
    if (riverBytes) {
      for (let i = 0; i < w * h; i++) {
        rgba[4 * i] = riverBytes[i];
        rgba[4 * i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  }

  // Desktop: 25 m terrain mesh; Mobile: 30 m terrain mesh (both retain 10 m GPU shader sampling)
  function getTargetMeshSegments() {
    const isMobile = window.innerWidth < 768;
    const spacingM = isMobile ? 30 : 25;
    if (!terrain.isRealMML) {
      return { segW: terrain.gridW - 1, segH: terrain.gridH - 1, spacingM: 100 };
    }
    const spanE = terrain.bounds.eMax - terrain.bounds.eMin;
    const spanN = terrain.bounds.nMax - terrain.bounds.nMin;
    const segW = Math.max(64, Math.min(760, Math.round(spanE / spacingM)));
    const segH = Math.max(64, Math.min(760, Math.round(spanN / spacingM)));
    return { segW, segH, spacingM };
  }

  const heightShader = `
    uniform highp sampler2D uHeight;
    uniform vec2 uHeightSize;
    uniform vec2 uRange;
    uniform float uIsRealMML;

    float decodeHeight(vec2 tc) {
      vec2 rg = texture2D(uHeight, clamp(tc, vec2(0.0), vec2(1.0))).rg;
      float q = rg.r * 255.0 + rg.g * 65280.0;
      return mix(uRange.x, uRange.y, q / 65535.0);
    }

    float elevationAt(vec2 uv) {
      vec2 st = vec2(uv.x, 1.0 - uv.y);
      vec2 gridPos = mix(
        st * (uHeightSize - 1.0),
        st * uHeightSize - 0.5,
        uIsRealMML
      );
      gridPos = clamp(gridPos, vec2(0.0), uHeightSize - 1.0);
      vec2 i0 = floor(gridPos);
      vec2 f = gridPos - i0;
      vec2 i1 = min(i0 + 1.0, uHeightSize - 1.0);
      vec2 inv = 1.0 / uHeightSize;

      float h00 = decodeHeight((i0 + 0.5) * inv);
      float h10 = decodeHeight((vec2(i1.x, i0.y) + 0.5) * inv);
      float h01 = decodeHeight((vec2(i0.x, i1.y) + 0.5) * inv);
      float h11 = decodeHeight((i1 + 0.5) * inv);
      return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
    }
  `;

  function createTerrain(lightTex, bytes, riverBytes) {
    const { segW, segH, spacingM } = getTargetMeshSegments();
    const geo = new THREE.PlaneBufferGeometry(terrain.worldW, terrain.worldH, segW, segH);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const elevAttr = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) / terrain.worldW + 0.5;
      const v = 0.5 - pos.getZ(i) / terrain.worldH;
      const h = sampleHeightGrid(u, v);
      elevAttr[i] = h;
      pos.setY(i, metersToSceneY(h));
    }
    geo.setAttribute('aElevation', new THREE.BufferAttribute(elevAttr, 1));

    const shoreLevels = [];
    for (let yr = -3500; yr <= -1500; yr += 100) {
      shoreLevels.push(getPlaceholderSeaLevel(yr));
    }

    const heightTex = createElevationTexture(bytes);
    const riverTex = createRiverTexture(riverBytes);

    terrainMat = new THREE.ShaderMaterial({
      uniforms: {
        uLightTex: { value: lightTex },
        uHeight: { value: heightTex },
        uHeightSize: { value: new THREE.Vector2(terrain.gridW, terrain.gridH) },
        uRange: { value: new THREE.Vector2(terrain.minElev, terrain.maxElev) },
        uIsRealMML: { value: terrain.isRealMML ? 1.0 : 0.0 },
        uRiverTex: { value: riverTex },
        uShowRiver: { value: (terrain.hasRiverMask && state.showRiver) ? 1.0 : 0.0 },
        uMinElev: { value: terrain.minElev },
        uMaxElev: { value: terrain.maxElev },
        uWaterLevel: { value: getPlaceholderSeaLevel(state.year) },
        uShowWater: { value: 1.0 },
        uShowShorelines: { value: state.showShorelines ? 1.0 : 0.0 },
        uShoreLevels: { value: shoreLevels },
        uCutaway: { value: 0.0 }
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        ${heightShader}
        uniform sampler2D uLightTex;
        uniform sampler2D uRiverTex;
        uniform float uShowRiver;
        uniform float uMinElev;
        uniform float uMaxElev;
        uniform float uWaterLevel;
        uniform float uShowWater;
        uniform float uShowShorelines;
        uniform float uShoreLevels[21];
        uniform float uCutaway;

        varying vec2 vUv;
        varying vec3 vWorldPos;

        vec3 elevationRamp(float h) {
          float span = max(uMaxElev - uMinElev, 1.0);
          float t = clamp((h - uMinElev) / span, 0.0, 1.0);
          vec3 c0 = vec3(0.76, 0.73, 0.66);
          vec3 c1 = vec3(0.85, 0.81, 0.72);
          vec3 c2 = vec3(0.77, 0.73, 0.62);
          vec3 c3 = vec3(0.67, 0.61, 0.50);
          vec3 c4 = vec3(0.57, 0.51, 0.43);
          if (t < 0.25) return mix(c0, c1, t / 0.25);
          if (t < 0.55) return mix(c1, c2, (t - 0.25) / 0.30);
          if (t < 0.80) return mix(c2, c3, (t - 0.55) / 0.25);
          return mix(c3, c4, (t - 0.80) / 0.20);
        }

        void main() {
          if (uCutaway > 0.5 && vWorldPos.z > 0.0) discard;

          vec2 texUv = vec2(vUv.x, 1.0 - vUv.y);
          float shade = texture2D(uLightTex, texUv).r;
          float vElev = elevationAt(vUv);

          vec3 baseCol = elevationRamp(vElev);
          vec3 col = baseCol * (0.48 + 0.62 * shade);

          if (uShowWater > 0.5 && vElev < uWaterLevel) {
            float depth = clamp((uWaterLevel - vElev) / 25.0, 0.0, 1.0);
            vec3 subCol = mix(vec3(0.45, 0.57, 0.60), vec3(0.16, 0.32, 0.39), depth);
            col = mix(col, subCol, 0.62);
          } else if (uShowRiver > 0.5) {
            float riverMask = texture2D(uRiverTex, texUv).r;
            if (riverMask > 0.15) {
              vec3 riverCol = vec3(0.18, 0.49, 0.59);
              col = mix(col, riverCol, smoothstep(0.15, 0.65, riverMask) * 0.88);
            }
          }

          if (uShowShorelines > 0.5) {
            float lineAlpha = 0.0;
            vec3 lineCol = vec3(0.72, 0.29, 0.18);
            for (int i = 0; i < 21; i++) {
              float lvl = uShoreLevels[i];
              if (uShowWater < 0.5 || lvl >= uWaterLevel - 0.15) {
                float d = abs(vElev - lvl);
                bool isMajor = (i == 0 || i == 5 || i == 10 || i == 15 || i == 20);
                float w = isMajor ? 0.22 : 0.12;
                float a = (1.0 - smoothstep(0.0, w, d)) * (isMajor ? 0.72 : 0.34);
                if (a > lineAlpha) {
                  lineAlpha = a;
                  lineCol = (i == 0) ? vec3(0.72, 0.29, 0.18) : (isMajor ? vec3(0.30, 0.28, 0.24) : vec3(0.44, 0.40, 0.35));
                }
              }
            }
            col = mix(col, lineCol, lineAlpha);
          }

          float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
          col *= mix(0.88, 1.0, smoothstep(0.0, 0.02, edge));

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    terrainMesh = new THREE.Mesh(geo, terrainMat);
    scene.add(terrainMesh);
    return spacingM;
  }

  function createWater() {
    const geo = new THREE.PlaneBufferGeometry(terrain.worldW, terrain.worldH);
    geo.rotateX(-Math.PI / 2);
    const { uHeight, uHeightSize, uRange, uIsRealMML } = terrainMat.uniforms;

    waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: {
        uHeight,
        uHeightSize,
        uRange,
        uIsRealMML,
        uWaterLevel: { value: getPlaceholderSeaLevel(state.year) },
        uCutaway: { value: 0.0 }
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        ${heightShader}
        uniform float uWaterLevel;
        uniform float uCutaway;
        varying vec2 vUv;
        varying vec3 vWorldPos;

        void main() {
          if (uCutaway > 0.5 && vWorldPos.z > 0.0) discard;
          float depth = uWaterLevel - elevationAt(vUv);
          if (depth <= 0.0) discard;

          float tDepth = clamp(depth / 22.0, 0.0, 1.0);
          vec3 shallow = vec3(0.24, 0.58, 0.66);
          vec3 deep = vec3(0.08, 0.34, 0.44);
          vec3 col = mix(shallow, deep, tDepth);

          float foam = 1.0 - smoothstep(0.0, 0.85, depth);
          col = mix(col, vec3(0.93, 0.95, 0.94), foam * 0.42);

          float alpha = clamp(0.58 + tDepth * 0.32 + foam * 0.12, 0.0, 0.9);
          gl_FragColor = vec4(col, alpha);
        }
      `
    });

    waterMesh = new THREE.Mesh(geo, waterMat);
    waterMesh.position.y = metersToSceneY(getPlaceholderSeaLevel(state.year));
    scene.add(waterMesh);
  }

  function createUpliftSheet() {
    upliftGroup = new THREE.Group();
    upliftGroup.visible = false;

    const segs = 32;
    const geo = new THREE.PlaneBufferGeometry(terrain.worldW, terrain.worldH, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      color: 0x0f5c6e,
      wireframe: true,
      transparent: true,
      opacity: 0.45
    });
    upliftSheetMesh = new THREE.Mesh(geo, mat);
    upliftGroup.add(upliftSheetMesh);

    const lineGeo = new THREE.BufferGeometry();
    const corners = [
      [-terrain.worldW / 2, -terrain.worldH / 2],
      [terrain.worldW / 2, -terrain.worldH / 2],
      [-terrain.worldW / 2, terrain.worldH / 2],
      [terrain.worldW / 2, terrain.worldH / 2]
    ];
    const pts = [];
    for (let i = 0; i < corners.length; i++) {
      pts.push(corners[i][0], 0, corners[i][1]);
      pts.push(corners[i][0], 22, corners[i][1]);
    }
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    upliftLines = new THREE.LineSegments(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0x5b6669, transparent: true, opacity: 0.35 })
    );
    upliftGroup.add(upliftLines);

    scene.add(upliftGroup);
    updateUpliftSheetGeometry();
  }

  function updateUpliftSheetGeometry() {
    if (!upliftSheetMesh) return;
    const pos = upliftSheetMesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) / terrain.worldW + 0.5;
      const v = 0.5 - pos.getZ(i) / terrain.worldH;
      const tiltM = getPlaceholderTilt(u, v, state.year);
      pos.setY(i, tiltM * 2.2);
    }
    pos.needsUpdate = true;
  }

  function createDeepTimeStack() {
    deepTimeGroup = new THREE.Group();
    deepTimeGroup.visible = false;
    deepTimeLayers = [];

    const { uHeight, uHeightSize, uRange, uIsRealMML } = terrainMat.uniforms;
    const sliceYears = [];
    for (let yr = -3500; yr <= -1500; yr += 100) {
      sliceYears.push(yr);
    }

    const sharedGeo = new THREE.PlaneBufferGeometry(terrain.worldW, terrain.worldH);
    sharedGeo.rotateX(-Math.PI / 2);

    for (let s = 0; s < sliceYears.length; s++) {
      const yr = sliceYears[s];
      const lvl = getPlaceholderSeaLevel(yr);
      const t = s / (sliceYears.length - 1);

      const col = new THREE.Color().setHSL(0.54 - t * 0.06, 0.48, 0.34 + t * 0.22);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uHeight,
          uHeightSize,
          uRange,
          uIsRealMML,
          uLevel: { value: lvl },
          uColor: { value: col },
          uCutaway: { value: 0.0 }
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vWorldPos;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          ${heightShader}
          uniform float uLevel;
          uniform vec3 uColor;
          uniform float uCutaway;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          void main() {
            if (uCutaway > 0.5 && vWorldPos.z > 0.0) discard;
            float depth = uLevel - elevationAt(vUv);
            if (depth <= 0.0) discard;
            float edge = 1.0 - smoothstep(0.0, 0.8, depth);
            vec3 c = mix(uColor, vec3(0.96, 0.95, 0.91), edge * 0.45);
            gl_FragColor = vec4(c, 0.28 + edge * 0.35);
          }
        `
      });

      const mesh = new THREE.Mesh(sharedGeo, mat);
      mesh.position.y = 4.0 + t * 34.0;
      mesh.userData = { year: yr };
      deepTimeGroup.add(mesh);
      deepTimeLayers.push(mesh);
    }

    scene.add(deepTimeGroup);
  }

  function createSiteMarkersAndLabels() {
    sitesGroup = new THREE.Group();
    const labelsLayer = document.getElementById('labels-layer');
    labelsLayer.innerHTML = '';
    labelElements = [];
    sitePinMeshes = [];

    const sphereGeo = new THREE.SphereBufferGeometry(1.1, 14, 14);
    const stemGeo = new THREE.CylinderBufferGeometry(0.15, 0.15, 2.2, 8);
    const stemMat = new THREE.MeshBasicMaterial({ color: 0x16363f });

    const select = document.getElementById('site-select');
    select.replaceChildren(new Option(KYPPI_SITES.length
      ? 'Select a place (' + KYPPI_SITES.length + ' Kyppi sites)…' : 'Select a place…', ''));
    document.getElementById('btn-site-names').disabled = !KYPPI_SITES.length;

    const optGroupMod = document.createElement('optgroup');
    optGroupMod.label = 'Modern Reference Places';
    MODERN_PLACES.forEach((p, idx) => {
      const w = enToWorld(p.e, p.n);
      if (!isInsideBounds(w.u, w.v)) return;
      const opt = document.createElement('option');
      opt.value = 'modern:' + idx;
      opt.textContent = p.name;
      optGroupMod.appendChild(opt);

      const el = document.createElement('div');
      el.className = 'map-label map-label-modern';
      el.textContent = p.name;
      labelsLayer.appendChild(el);
      labelElements.push({ el, isModern: true, u: w.u, v: w.v, x: w.x, z: w.z, yOffset: 3.2 });
    });
    select.appendChild(optGroupMod);

    const optGroupKyppi = document.createElement('optgroup');
    optGroupKyppi.label = 'Kyppi sites (' + KYPPI_SITES.length + ')';
    KYPPI_SITES.forEach((site) => {
      const w = enToWorld(site.e, site.n);
      if (!isInsideBounds(w.u, w.v)) return;

      const opt = document.createElement('option');
      opt.value = 'site:' + site.id;
      opt.textContent = site.id + '. ' + site.name + ' (' + site.period + ')';
      optGroupKyppi.appendChild(opt);

      const elev = sampleHeightGrid(w.u, w.v);
      const colHex = getPeriodColorHex(site.period);

      const pinGroup = new THREE.Group();
      const head = new THREE.Mesh(
        sphereGeo,
        new THREE.MeshBasicMaterial({ color: new THREE.Color(colHex) })
      );
      head.position.y = 2.3;
      head.userData = { site };

      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.y = 1.1;

      pinGroup.add(stem);
      pinGroup.add(head);
      pinGroup.position.set(w.x, metersToSceneY(elev), w.z);
      pinGroup.userData = { site, u: w.u, v: w.v, elev };

      sitesGroup.add(pinGroup);
      sitePinMeshes.push(head);

      const el = document.createElement('div');
      el.className = 'map-label map-label-site';
      const dot = document.createElement('span');
      dot.className = 'site-dot';
      dot.style.background = colHex;
      const lbl = document.createElement('span');
      lbl.textContent = site.name;
      el.appendChild(dot);
      el.appendChild(lbl);
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectKyppiSite(site, true);
      });
      labelsLayer.appendChild(el);
      labelElements.push({
        el,
        isModern: false,
        site,
        u: w.u,
        v: w.v,
        x: w.x,
        z: w.z,
        yOffset: 4.0
      });
    });
    if (KYPPI_SITES.length) select.appendChild(optGroupKyppi);
    scene.add(sitesGroup);
  }

  function createInspectPole() {
    inspectPoleGroup = new THREE.Group();
    inspectPoleGroup.visible = false;

    const stripeCount = 6;
    const stripeH = 1.6;
    const cylGeo = new THREE.CylinderBufferGeometry(0.24, 0.24, stripeH, 10);
    const darkMat = new THREE.MeshBasicMaterial({ color: 0x16363f });
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xfcfbf7 });

    for (let i = 0; i < stripeCount; i++) {
      const seg = new THREE.Mesh(cylGeo, i % 2 === 0 ? darkMat : lightMat);
      seg.position.y = (i + 0.5) * stripeH;
      inspectPoleGroup.add(seg);
    }

    const cap = new THREE.Mesh(
      new THREE.SphereBufferGeometry(0.45, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xb84a2f })
    );
    cap.position.y = stripeCount * stripeH + 0.2;
    inspectPoleGroup.add(cap);

    scene.add(inspectPoleGroup);
  }

  function disposeGroupOrMesh(obj) {
    if (!obj) return;
    scene.remove(obj);
    const geometries = new Set();
    const materials = new Set();
    obj.traverse((child) => {
      if (child.geometry) geometries.add(child.geometry);
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => materials.add(m));
        } else {
          materials.add(child.material);
        }
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }

  function rebuildSceneMeshes(lightTex, bytes, riverBytes) {
    if (terrainMat) {
      terrainMat.uniforms.uLightTex.value.dispose();
      terrainMat.uniforms.uHeight.value.dispose();
      terrainMat.uniforms.uRiverTex.value.dispose();
    }
    disposeGroupOrMesh(terrainMesh);
    disposeGroupOrMesh(waterMesh);
    disposeGroupOrMesh(upliftGroup);
    disposeGroupOrMesh(deepTimeGroup);
    disposeGroupOrMesh(sitesGroup);

    const spacingM = createTerrain(lightTex, bytes, riverBytes);
    createWater();
    createUpliftSheet();
    createDeepTimeStack();
    createSiteMarkersAndLabels();

    // Adjust default camera distance to fit new bounds cleanly
    const diag = Math.hypot(terrain.worldW, terrain.worldH);
    camCtrl.defaultSpherical.radius = Math.max(120, Math.min(280, diag * 0.8));
    camCtrl.target.copy(camCtrl.defaultTarget);
    camCtrl.spherical = { ...camCtrl.defaultSpherical };
    updateCameraTransform();

    clearInspection();
    updateViewMode();
    updateWaterAndMetrics();
    return spacingM;
  }

  // =========================================================================
  // 5. STATE UPDATES: WATER SLIDER, CURVE, RELIEF, VIEWS & INSPECTION
  // =========================================================================
  function buildWaterCurveSVG() {
    const svgW = 320;
    const topPad = 6;
    const botY = 44;
    const minL = 20.0;
    const maxL = 52.0;

    let lineD = '';
    let areaD = 'M 0 ' + botY + ' ';
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const yr = -3500 + t * 2000;
      const lvl = getPlaceholderSeaLevel(yr);
      const x = t * svgW;
      const norm = (lvl - minL) / (maxL - minL);
      const y = botY - norm * (botY - topPad);
      lineD += (i === 0 ? 'M ' : 'L ') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      areaD += 'L ' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    }
    areaD += 'L ' + svgW + ' ' + botY + ' Z';

    document.getElementById('curve-line').setAttribute('d', lineD.trim());
    document.getElementById('curve-area').setAttribute('d', areaD);
  }

  function updateCurveScrubber() {
    const t = Math.max(0, Math.min(1, (state.year - (-3500)) / 2000));
    const lvl = getPlaceholderSeaLevel(state.year);
    const norm = (lvl - 20.0) / (52.0 - 20.0);
    const yPx = 44 - norm * (44 - 6);
    const yPct = (yPx / 48) * 100;

    const xSvg = t * 320;
    document.getElementById('scrubber-line').setAttribute('x1', xSvg.toFixed(1));
    document.getElementById('scrubber-line').setAttribute('x2', xSvg.toFixed(1));

    const knob = document.getElementById('scrubber-knob');
    knob.style.left = (t * 100).toFixed(2) + '%';
    knob.style.top = yPct.toFixed(2) + '%';

    const scrubber = document.getElementById('curve-scrubber');
    scrubber.setAttribute('aria-valuenow', String(Math.round(state.year)));
  }

  function updateExaggeration() {
    if (!terrainMesh) return;
    const pos = terrainMesh.geometry.attributes.position;
    const elevAttr = terrainMesh.geometry.attributes.aElevation;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, metersToSceneY(elevAttr.getX(i)));
    }
    pos.needsUpdate = true;

    if (sitesGroup) {
      sitesGroup.children.forEach((pin) => {
        pin.position.y = metersToSceneY(pin.userData.elev);
      });
    }
    if (inspectPoleGroup && inspectPoleGroup.visible && state.inspectPoint) {
      const lift = state.view === 'uplift' ? 22.0 : 0.0;
      inspectPoleGroup.position.y = metersToSceneY(state.inspectPoint.elev) + lift;
    }
    if (waterMesh) {
      const lift = state.view === 'uplift' ? 22.0 : 0.0;
      waterMesh.position.y = metersToSceneY(getPlaceholderSeaLevel(state.year)) + lift;
    }
  }

  function updateWaterAndMetrics() {
    const yr = Math.round(state.year);
    const lvl = getPlaceholderSeaLevel(yr);
    const yrLabel = Math.abs(yr) + ' BC';

    if (terrainMat) {
      terrainMat.uniforms.uWaterLevel.value = lvl;
      terrainMat.uniforms.uShowShorelines.value = state.showShorelines ? 1.0 : 0.0;
      terrainMat.uniforms.uShowRiver.value = (terrain.hasRiverMask && state.showRiver) ? 1.0 : 0.0;
    }
    if (waterMesh && waterMat) {
      waterMat.uniforms.uWaterLevel.value = lvl;
      const lift = state.view === 'uplift' ? 22.0 : 0.0;
      waterMesh.position.y = metersToSceneY(lvl) + lift;
    }
    if (state.view === 'uplift') {
      updateUpliftSheetGeometry();
    }
    if (state.view === 'deeptime') {
      deepTimeLayers.forEach((layer) => {
        layer.visible = layer.userData.year <= state.year + 10;
      });
    }

    // Compute sea vs. land coverage on a fast stride sample
    const g = terrain.heightGrid;
    const stride = Math.max(1, Math.floor(g.length / 10000));
    let seaCount = 0;
    let totalSampled = 0;
    for (let i = 0; i < g.length; i += stride) {
      if (g[i] < lvl) seaCount++;
      totalSampled++;
    }
    const seaPct = totalSampled > 0 ? Math.round((seaCount / totalSampled) * 100) : 0;
    const landPct = 100 - seaPct;
    const seaKm = Math.round((seaPct / 100) * terrain.totalAreaKm2);
    const landKm = Math.round(terrain.totalAreaKm2 - seaKm);

    const stageInfo = getStageMetadata(yr);
    document.getElementById('readout-year').textContent = yrLabel;
    document.getElementById('readout-stage').textContent = stageInfo.stage;
    document.getElementById('readout-desc').textContent = stageInfo.desc;
    document.getElementById('metric-level').textContent = lvl.toFixed(1);
    document.getElementById('metric-sea').textContent = seaPct + '%';
    document.getElementById('metric-sea-km').textContent = seaKm + ' km²';
    document.getElementById('metric-land').textContent = landPct + '%';
    document.getElementById('metric-land-km').textContent = landKm + ' km²';

    // Highlight nearest stage button
    document.querySelectorAll('.stage-btn').forEach((btn) => {
      const btnYr = parseInt(btn.dataset.year, 10);
      btn.classList.toggle('is-active', Math.abs(btnYr - yr) < 120);
    });

    updateCurveScrubber();
    updateInspectWaterReadout();
  }

  function updateViewMode() {
    const isCoast = state.view === 'coast';
    const isUplift = state.view === 'uplift';
    const isDeep = state.view === 'deeptime';

    const lift = isUplift ? 22.0 : 0.0;
    if (terrainMesh) {
      terrainMesh.position.y = lift;
      terrainMat.uniforms.uShowWater.value = (isCoast || isUplift) ? 1.0 : 0.0;
      terrainMat.uniforms.uCutaway.value = (isDeep && state.cutaway) ? 1.0 : 0.0;
    }
    if (waterMesh) {
      waterMesh.visible = isCoast || isUplift;
      waterMesh.position.y = metersToSceneY(getPlaceholderSeaLevel(state.year)) + lift;
      waterMat.uniforms.uCutaway.value = (isDeep && state.cutaway) ? 1.0 : 0.0;
    }
    if (sitesGroup) {
      sitesGroup.visible = !isDeep;
      sitesGroup.position.y = lift;
    }
    if (inspectPoleGroup) {
      inspectPoleGroup.position.y =
        (state.inspectPoint ? metersToSceneY(state.inspectPoint.elev) : 0) + lift;
    }
    if (upliftGroup) {
      upliftGroup.visible = isUplift;
      if (isUplift) updateUpliftSheetGeometry();
    }
    if (deepTimeGroup) {
      deepTimeGroup.visible = isDeep;
      deepTimeLayers.forEach((layer) => {
        layer.material.uniforms.uCutaway.value = state.cutaway ? 1.0 : 0.0;
        layer.visible = isDeep && layer.userData.year <= state.year + 10;
      });
    }

    document.getElementById('cutaway-wrap').classList.toggle('hidden', !isDeep);
    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.view === state.view);
    });
  }

  function updateInspectWaterReadout() {
    if (!state.inspectPoint) return;
    const yr = Math.round(state.year);
    const lvl = getPlaceholderSeaLevel(yr);
    const diff = state.inspectPoint.elev - lvl;
    const yrLabel = Math.abs(yr) + ' BC';

    document.getElementById('inspect-year-label').textContent = yrLabel;
    const el = document.getElementById('inspect-rel-water');
    if (diff >= 0) {
      el.textContent = '+' + diff.toFixed(1) + ' m above modeled water';
      el.className = 'inspect-water-dry';
    } else {
      el.textContent = Math.abs(diff).toFixed(1) + ' m water depth';
      el.className = 'inspect-water-wet';
    }
  }

  function showInspectPoleAt(x, z, elev) {
    const lift = state.view === 'uplift' ? 22.0 : 0.0;
    inspectPoleGroup.position.set(x, metersToSceneY(elev) + lift, z);
    inspectPoleGroup.visible = true;
  }

  function selectKyppiSite(site, focusCamera) {
    const w = enToWorld(site.e, site.n);
    if (!isInsideBounds(w.u, w.v)) return;
    const elev = sampleHeightGrid(w.u, w.v);

    state.selectedSite = site;
    state.inspectPoint = { x: w.x, z: w.z, elev };
    showInspectPoleAt(w.x, w.z, elev);

    document.getElementById('inspect-type').textContent = 'Kyppi Archaeological Site #' + site.id;
    document.getElementById('inspect-title').textContent = site.name;
    document.getElementById('inspect-coords').textContent = 'E ' + site.e.toFixed(2) + ', N ' + site.n.toFixed(2);
    document.getElementById('inspect-period').textContent = site.period;
    document.getElementById('inspect-ref').textContent = site.ref;
    document.getElementById('inspect-link').href = site.url;

    document.getElementById('row-aikakausi').classList.remove('hidden');
    document.getElementById('row-ref').classList.remove('hidden');
    document.getElementById('row-kyppi').classList.remove('hidden');
    document.getElementById('inspect-card').classList.remove('hidden');
    document.getElementById('site-select').value = 'site:' + site.id;

    updateInspectWaterReadout();

    if (focusCamera) {
      camCtrl.target.set(w.x, metersToSceneY(elev), w.z);
      camCtrl.spherical.radius = Math.min(camCtrl.spherical.radius, 110);
      updateCameraTransform();
    }
  }

  function selectModernPlace(place) {
    const w = enToWorld(place.e, place.n);
    if (!isInsideBounds(w.u, w.v)) return;
    const elev = sampleHeightGrid(w.u, w.v);

    state.selectedSite = null;
    state.inspectPoint = { x: w.x, z: w.z, elev };
    showInspectPoleAt(w.x, w.z, elev);

    document.getElementById('inspect-type').textContent = 'Modern Reference Place';
    document.getElementById('inspect-title').textContent = place.name;
    document.getElementById('inspect-coords').textContent = 'E ' + Math.round(place.e) + ', N ' + Math.round(place.n);
    document.getElementById('row-aikakausi').classList.add('hidden');
    document.getElementById('row-ref').classList.add('hidden');
    document.getElementById('row-kyppi').classList.add('hidden');
    document.getElementById('inspect-card').classList.remove('hidden');

    updateInspectWaterReadout();
    camCtrl.target.set(w.x, metersToSceneY(elev), w.z);
    camCtrl.spherical.radius = Math.min(camCtrl.spherical.radius, 125);
    updateCameraTransform();
  }

  function inspectTerrainPoint(worldPt) {
    const en = worldToEN(worldPt.x, worldPt.z);
    if (!isInsideBounds(en.u, en.v)) return;
    const elev = sampleHeightGrid(en.u, en.v);

    state.selectedSite = null;
    state.inspectPoint = { x: worldPt.x, z: worldPt.z, elev };
    showInspectPoleAt(worldPt.x, worldPt.z, elev);

    document.getElementById('inspect-type').textContent = 'Terrain Cell (' + elev.toFixed(1) + ' m N2000)';
    document.getElementById('inspect-title').textContent = 'Selected Map Point';
    document.getElementById('inspect-coords').textContent = 'E ' + Math.round(en.e) + ', N ' + Math.round(en.n);
    document.getElementById('row-aikakausi').classList.add('hidden');
    document.getElementById('row-ref').classList.add('hidden');
    document.getElementById('row-kyppi').classList.add('hidden');
    document.getElementById('inspect-card').classList.remove('hidden');
    document.getElementById('site-select').value = '';

    updateInspectWaterReadout();
  }

  function clearInspection() {
    state.selectedSite = null;
    state.inspectPoint = null;
    if (inspectPoleGroup) inspectPoleGroup.visible = false;
    document.getElementById('inspect-card').classList.add('hidden');
    document.getElementById('site-select').value = '';
  }

  // Project 3D anchors to 2D HTML labels
  const projVec = new THREE.Vector3();
  function updateLabels() {
    const viewport = document.getElementById('map-viewport');
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    const lift = state.view === 'uplift' ? 22.0 : 0.0;
    const hideAll = state.view === 'deeptime';

    for (let i = 0; i < labelElements.length; i++) {
      const item = labelElements[i];
      const isSelected = !item.isModern && state.selectedSite && item.site.id === state.selectedSite.id;
      const visible =
        !hideAll &&
        (item.isModern ? state.showLabels : (state.showSiteNames || isSelected));

      if (!visible) {
        item.el.style.display = 'none';
        continue;
      }

      const elev = sampleHeightGrid(item.u, item.v);
      projVec.set(item.x, metersToSceneY(elev) + item.yOffset + lift, item.z);
      projVec.project(camera);

      if (projVec.z > 1 || projVec.x < -1.1 || projVec.x > 1.1 || projVec.y < -1.1 || projVec.y > 1.1) {
        item.el.style.display = 'none';
        continue;
      }

      const sx = (projVec.x * 0.5 + 0.5) * w;
      const sy = (-projVec.y * 0.5 + 0.5) * h;
      item.el.style.display = item.isModern ? 'block' : 'inline-flex';
      item.el.style.left = sx.toFixed(1) + 'px';
      item.el.style.top = sy.toFixed(1) + 'px';
      if (!item.isModern) {
        item.el.classList.toggle('active', Boolean(isSelected));
      }
    }
  }

  // =========================================================================
  // 6. INPUT CONTROLS (ORBIT, PAN, ZOOM, RAYCAST & UI LISTENERS)
  // =========================================================================
  function setupPointerAndKeyboardControls(container) {
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    function handlePick(clientX, clientY) {
      if (state.view === 'deeptime') return;
      const rect = container.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const pinHits = raycaster.intersectObjects(sitePinMeshes, false);
      if (pinHits.length > 0 && pinHits[0].object.userData.site) {
        selectKyppiSite(pinHits[0].object.userData.site, false);
        return;
      }

      if (terrainMesh) {
        const terrainHits = raycaster.intersectObject(terrainMesh, false);
        if (terrainHits.length > 0) {
          inspectTerrainPoint(terrainHits[0].point);
        }
      }
    }

    function panBy(dx, dy) {
      const panSpeed = camCtrl.spherical.radius * 0.0014;
      const forward = new THREE.Vector3();
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

      camCtrl.target.addScaledVector(right, -dx * panSpeed);
      camCtrl.target.addScaledVector(forward, dy * panSpeed);
      const maxX = terrain.worldW * 0.6;
      const maxZ = terrain.worldH * 0.6;
      camCtrl.target.x = Math.max(-maxX, Math.min(maxX, camCtrl.target.x));
      camCtrl.target.z = Math.max(-maxZ, Math.min(maxZ, camCtrl.target.z));
      updateCameraTransform();
    }

    container.addEventListener('contextmenu', (e) => e.preventDefault());

    container.addEventListener('mousedown', (e) => {
      camCtrl.isDragging = true;
      camCtrl.dragButton = e.button;
      camCtrl.dragMoved = false;
      camCtrl.prevX = e.clientX;
      camCtrl.prevY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!camCtrl.isDragging) return;
      const dx = e.clientX - camCtrl.prevX;
      const dy = e.clientY - camCtrl.prevY;
      if (Math.hypot(dx, dy) > 3) camCtrl.dragMoved = true;
      camCtrl.prevX = e.clientX;
      camCtrl.prevY = e.clientY;

      if (camCtrl.dragButton === 2 || e.shiftKey) {
        panBy(dx, dy);
      } else {
        camCtrl.spherical.theta -= dx * 0.0065;
        camCtrl.spherical.phi -= dy * 0.0065;
        updateCameraTransform();
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!camCtrl.isDragging) return;
      const wasClick = !camCtrl.dragMoved && camCtrl.dragButton === 0;
      camCtrl.isDragging = false;
      if (wasClick) handlePick(e.clientX, e.clientY);
    });

    container.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.09 : 0.92;
      camCtrl.spherical.radius *= factor;
      updateCameraTransform();
    }, { passive: false });

    // Touch controls (1-finger rotate, 2-finger pinch + pan, tap to inspect)
    container.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        camCtrl.isDragging = true;
        camCtrl.dragMoved = false;
        camCtrl.prevX = e.touches[0].clientX;
        camCtrl.prevY = e.touches[0].clientY;
      } else if (e.touches.length === 2) {
        camCtrl.isDragging = false;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        camCtrl.pinchDist = Math.hypot(dx, dy);
        camCtrl.prevX = (e.touches[0].clientX + e.touches[1].clientX) * 0.5;
        camCtrl.prevY = (e.touches[0].clientY + e.touches[1].clientY) * 0.5;
      }
    }, { passive: true });

    container.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (e.touches.length === 1 && camCtrl.isDragging) {
        const dx = e.touches[0].clientX - camCtrl.prevX;
        const dy = e.touches[0].clientY - camCtrl.prevY;
        if (Math.hypot(dx, dy) > 4) camCtrl.dragMoved = true;
        camCtrl.prevX = e.touches[0].clientX;
        camCtrl.prevY = e.touches[0].clientY;
        camCtrl.spherical.theta -= dx * 0.007;
        camCtrl.spherical.phi -= dy * 0.007;
        updateCameraTransform();
      } else if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        if (camCtrl.pinchDist > 0) {
          camCtrl.spherical.radius *= camCtrl.pinchDist / Math.max(dist, 1);
        }
        camCtrl.pinchDist = dist;

        const midX = (e.touches[0].clientX + e.touches[1].clientX) * 0.5;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) * 0.5;
        panBy(midX - camCtrl.prevX, midY - camCtrl.prevY);
        camCtrl.prevX = midX;
        camCtrl.prevY = midY;
      }
    }, { passive: false });

    container.addEventListener('touchend', (e) => {
      if (camCtrl.isDragging && !camCtrl.dragMoved && e.changedTouches.length === 1) {
        handlePick(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
      }
      camCtrl.isDragging = false;
      camCtrl.pinchDist = 0;
    });

    // Keyboard navigation when canvas has focus
    container.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        if (e.shiftKey) panBy(18, 0);
        else { camCtrl.spherical.theta += 0.08; updateCameraTransform(); }
      } else if (e.key === 'ArrowRight') {
        if (e.shiftKey) panBy(-18, 0);
        else { camCtrl.spherical.theta -= 0.08; updateCameraTransform(); }
      } else if (e.key === 'ArrowUp') {
        if (e.shiftKey) panBy(0, 18);
        else { camCtrl.spherical.phi -= 0.06; updateCameraTransform(); }
      } else if (e.key === 'ArrowDown') {
        if (e.shiftKey) panBy(0, -18);
        else { camCtrl.spherical.phi += 0.06; updateCameraTransform(); }
      } else if (e.key === '+' || e.key === '=') {
        camCtrl.spherical.radius *= 0.88;
        updateCameraTransform();
      } else if (e.key === '-') {
        camCtrl.spherical.radius *= 1.14;
        updateCameraTransform();
      } else if (e.key === 'Home') {
        camCtrl.target.copy(camCtrl.defaultTarget);
        camCtrl.spherical = { ...camCtrl.defaultSpherical };
        updateCameraTransform();
      }
    });
  }

  function setupUIControls() {
    // View tabs
    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.view = btn.dataset.view;
        updateViewMode();
        updateWaterAndMetrics();
      });
    });

    // Segmented map toolbar
    const btnLabels = document.getElementById('btn-labels');
    btnLabels.addEventListener('click', () => {
      state.showLabels = !state.showLabels;
      btnLabels.classList.toggle('is-active', state.showLabels);
    });

    const btnSiteNames = document.getElementById('btn-site-names');
    btnSiteNames.addEventListener('click', () => {
      state.showSiteNames = !state.showSiteNames;
      btnSiteNames.classList.toggle('is-active', state.showSiteNames);
    });

    document.getElementById('btn-reset-cam').addEventListener('click', () => {
      camCtrl.target.copy(camCtrl.defaultTarget);
      camCtrl.spherical = { ...camCtrl.defaultSpherical };
      updateCameraTransform();
    });

    document.getElementById('compass-btn').addEventListener('click', () => {
      camCtrl.spherical.theta = 0;
      updateCameraTransform();
    });

    document.getElementById('btn-zoom-in').addEventListener('click', () => {
      camCtrl.spherical.radius *= 0.82;
      updateCameraTransform();
    });

    document.getElementById('btn-zoom-out').addEventListener('click', () => {
      camCtrl.spherical.radius *= 1.22;
      updateCameraTransform();
    });

    // Shoreline, River & Cutaway checkboxes
    document.getElementById('chk-shorelines').addEventListener('change', (e) => {
      state.showShorelines = e.target.checked;
      updateWaterAndMetrics();
    });

    document.getElementById('chk-river').addEventListener('change', (e) => {
      state.showRiver = e.target.checked;
      updateWaterAndMetrics();
    });

    document.getElementById('chk-cutaway').addEventListener('change', (e) => {
      state.cutaway = e.target.checked;
      updateViewMode();
    });

    // Play / Pause timeline
    const playBtn = document.getElementById('btn-play');
    const playIcon = document.getElementById('play-icon');
    playBtn.addEventListener('click', () => {
      state.playing = !state.playing;
      if (state.playing && state.year >= -1505) {
        state.year = -3500;
      }
      playIcon.textContent = state.playing ? '❚❚' : '▶';
      playIcon.classList.toggle('is-paused', !state.playing);
    });

    // Interactive SVG water-level curve scrubber
    const scrubber = document.getElementById('curve-scrubber');
    let scrubbing = false;

    function scrubFromClientX(clientX) {
      const rect = scrubber.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
      state.year = -3500 + t * 2000;
      updateWaterAndMetrics();
    }

    scrubber.addEventListener('pointerdown', (e) => {
      scrubbing = true;
      state.playing = false;
      playIcon.textContent = '▶';
      playIcon.classList.add('is-paused');
      scrubber.setPointerCapture(e.pointerId);
      scrubFromClientX(e.clientX);
    });
    scrubber.addEventListener('pointermove', (e) => {
      if (!scrubbing) return;
      scrubFromClientX(e.clientX);
    });
    scrubber.addEventListener('pointerup', () => {
      scrubbing = false;
    });
    scrubber.addEventListener('pointercancel', () => {
      scrubbing = false;
    });
    scrubber.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        state.year = Math.max(-3500, state.year - 50);
        updateWaterAndMetrics();
      } else if (e.key === 'ArrowRight') {
        state.year = Math.min(-1500, state.year + 50);
        updateWaterAndMetrics();
      }
    });

    // Stage preset buttons
    document.querySelectorAll('.stage-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.playing = false;
        playIcon.textContent = '▶';
        playIcon.classList.add('is-paused');
        state.year = parseInt(btn.dataset.year, 10);
        updateWaterAndMetrics();
      });
    });

    // Inspect dropdown
    document.getElementById('site-select').addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) {
        clearInspection();
        return;
      }
      const [kind, rawId] = val.split(':');
      if (kind === 'site') {
        const site = KYPPI_SITES.find((s) => s.id === parseInt(rawId, 10));
        if (site) selectKyppiSite(site, true);
      } else if (kind === 'modern') {
        const place = MODERN_PLACES[parseInt(rawId, 10)];
        if (place) selectModernPlace(place);
      }
    });

    document.getElementById('btn-close-inspect').addEventListener('click', clearInspection);

    // Local MML data file picker
    document.getElementById('mml-file-input').addEventListener('change', (e) => {
      if (e.target.files.length) loadMML(Array.from(e.target.files));
      e.target.value = '';
    });

    // Vertical relief slider (5x - 8x)
    const exagSlider = document.getElementById('exag-slider');
    const exagVal = document.getElementById('exag-val');
    exagSlider.addEventListener('input', (e) => {
      state.exaggeration = parseFloat(e.target.value);
      exagVal.textContent = state.exaggeration + '×';
      updateExaggeration();
    });

    // About modal
    const aboutModal = document.getElementById('about-modal');
    const openAbout = () => aboutModal.classList.remove('hidden');
    const closeAbout = () => aboutModal.classList.add('hidden');
    document.getElementById('btn-about-mobile').addEventListener('click', openAbout);
    document.getElementById('btn-about-desktop').addEventListener('click', openAbout);
    document.getElementById('btn-close-about').addEventListener('click', closeAbout);
    aboutModal.addEventListener('click', (e) => {
      if (e.target === aboutModal) closeAbout();
    });
  }

  // =========================================================================
  // 7. INITIALIZATION & ANIMATION LOOP
  // =========================================================================
  function resizeRenderer() {
    const container = document.getElementById('canvas-container');
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.1);

    if (state.playing) {
      state.year += dt * 110; // ~18 sec full 3500 -> 1500 BC sweep
      if (state.year >= -1500) {
        state.year = -1500;
        state.playing = false;
        const playIcon = document.getElementById('play-icon');
        playIcon.textContent = '▶';
        playIcon.classList.add('is-paused');
      }
      updateWaterAndMetrics();
    }

    updateLabels();
    renderer.render(scene, camera);
  }

  window.onload = function () {
    try {
      const container = document.getElementById('canvas-container');
      scene = new THREE.Scene();
      scene.background = new THREE.Color(0xd6dcde);

      camera = new THREE.PerspectiveCamera(42, 1, 1, 1800);
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      container.appendChild(renderer.domElement);

      buildSyntheticTerrainData();
      const synthLightTex = bakeLightingTexture();
      createTerrain(synthLightTex, null, null);
      createWater();
      createUpliftSheet();
      createDeepTimeStack();
      createSiteMarkersAndLabels();
      createInspectPole();

      buildWaterCurveSVG();
      setupPointerAndKeyboardControls(container);
      setupUIControls();
      updateCameraTransform();
      updateViewMode();
      updateWaterAndMetrics();
      resizeRenderer();

      window.addEventListener('resize', resizeRenderer);
      animate();

      // Automatically load ./data/terrain.json if hosted alongside data/
      if (location.protocol !== 'file:') loadMML();
    } catch (err) {
      const banner = document.getElementById('error-banner');
      document.getElementById('error-text').textContent = err.message || 'Could not initialize WebGL context.';
      banner.classList.remove('hidden');
    }
  };
})();
