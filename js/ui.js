/**
 * KinoCam Hyperspectral 3D Roadmap — Frontend UI Controller (AI-4)
 *
 * Wires the 2-tab optical studio UI to:
 *  - physics_engine.js (AI-2): exact Δy, 16 mm f/4 slit projection, FPS & Phase 2 4-UV math
 *  - scene3d.js (AI-3): Three.js WebGL2 60 fps raster viewport (with graceful fallback)
 *  - server.py / Blender 5.3.1 (AI-5 / AI-1): optional Cycles CPU ray-tracing bridge
 *  - config/verification_items.json (AI-4 / AI-6): Phase 1 vs. Phase 2 verification matrix
 */

import {createHeadPanel} from './head_panel.js';
import {isHead, ledPoint} from '../bar/js/lens_config.js';
import {
  ConveyorSimulation,
  DEFAULTS, LINE_PX, CROP_FPS,
  RULER_PRESETS_MM,
  SLIDERS,
  SLOWMO,
  UV_CHANNELS,
  fromSlider,
  heightForFullWidth,
  toSlider,
} from './physics_engine.js';
import { HEAD_W } from './led_sources.js';
import { createDimsController } from './dims.js';
import { createTargetLibrary } from './targets.js';
import { createScanPreview } from './scan_preview.js';
import { createScanFigure } from './scan_figure.js';
import { createPcScreen, pcRequirements } from './pc_screen.js';
import { renderPcPanel } from './pc_panel.js';
import { buildReport, buildDimsReport, buildMachineReport, download } from './report.js';
import { makeFloatingWindow } from './floating_windows.js';
import { followDrawer } from './drawer_follow.js';
import { glideMarkers } from './ink.js';
import { numberField } from './num_field.js';
import { createStudioPanel } from './studio/panel.js';
import { createSimPanel } from './studio/sim_panel.js';

const DEFAULT_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1OKvaHnzRDPgl_QShqen0bXhV_-IW65CeumdWnQP373c/edit';

const SPEED_TARGET_MIN_MM_S = 10.0;
const SPEED_TARGET_MAX_MM_S = 60.0;

const RESOLUTION_MAP = Object.freeze({
  '720p':  { width: 1280, height: 720,  label: '1280 × 720 px (Preview)' },
  '1080p': { width: 1920, height: 1080, label: '1920 × 1080 px (Full HD)' },
  '4k':    { width: 3840, height: 2160, label: '3840 × 2160 px (4K UHD)' },
});


const BUILTIN_LED_PRESETS = {
  baseline: {
    label: 'Baseline Modular Bar (Placeholder)',
    glb: null,
    note: 'Anchors: LED_Mount_UV / LED_Mount_NIR — baseline modular bar placeholder (flat top reserved for heatsink/cooling).',
  },
  side_ellipse: {
    label: 'UV Sim · Side Elliptical Reflectors (Machined)',
    glb: null,
    note: 'Machined coated elliptical reflectors · two 12-LED bars per head.',
  },
  side_ellipse_sheet: {
    label: 'UV Sim · Side Elliptical Reflectors (Sheet Al)',
    glb: null,
    note: 'Formed UV aluminium reflectors · two 12-LED bars per head.',
  },
  side_rod: {
    label: 'UV Sim · Dual Rod Lens Bar',
    glb: null,
    note: 'UV simulation profile: bilateral fused-silica rod lens bar · compact cross-section keeping camera cone clear.',
  },
};

// Embedded seed snapshot matching config/verification_items.json (used if opened via file:// without HTTP)
const FALLBACK_VERIFICATION_DATA = {
  sheet_url: DEFAULT_SHEET_URL,
  items: [
    {
      id: '1.1',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Cameras',
      item: 'VIS & NIR Cameras (KinoCam)',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'We provide two inline hyperspectral cameras (one VIS and one NIR, KinoCam), without front objectives, mounted at an adjustable working distance above the belt.',
      notes: 'Camera and optical configuration will be finalized during our radiometric tests.',
    },
    {
      id: '1.2',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Optics',
      item: 'Front Objectives (VIS & NIR)',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'Client provides the two C-mount front objectives (one VIS, one NIR).',
      notes: 'Recommended references confirmed separately by email.',
    },
    {
      id: '1.3',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Lighting',
      item: 'Illumination System (UV & NIR)',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'We provide the illumination system for both VIS (UV excitation) and NIR (~980 nm) stations, as originally agreed. Final optical design, power sizing, and dimensions will be finalized during testing.',
      notes: '',
    },
    {
      id: '1.4',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Cooling',
      item: 'Thermal Management (No Airflow on Flour)',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'Cooling is included in Phase 1 and designed so no airflow disturbs or lifts the flour. Final cooling architecture (passive or active) will be confirmed after thermal testing.',
      notes: '',
    },
    {
      id: '1.5',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Geometry',
      item: 'Field of View (FOV) & Belt Width',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'Target field of view across the conveyor belt is 4 to 5 cm.',
      notes: 'Please confirm the exact working width of the flour band if different.',
    },
    {
      id: '1.6',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Conveyor',
      item: 'Conveyor Speed',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'Operating conveyor speed between 1 and 6 cm/s.',
      notes: 'Question: Is the conveyor speed fixed during a run or variable (and is a belt speed encoder available)? What is the typical operating speed?',
    },
    {
      id: '1.7',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Measurement',
      item: 'Fluorescence (400–720 nm)',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'Fluorescence measurement in the visible range (400–720 nm) under UV excitation.',
      notes: '',
    },
    {
      id: '1.8',
      section: '1. Phase 1 — Target: Mid-February',
      category: 'Measurement',
      item: 'Moisture (~980 nm)',
      status: 'Phase 1 (Mid-Feb)',
      specification: 'NIR spectral measurement around 980 nm for moisture assessment.',
      notes: 'Please share target moisture range and accuracy requirements if defined.',
    },
    {
      id: '2.1',
      section: '2. Phase 2 — Target: TBD',
      category: 'Lighting',
      item: 'Multi-Wavelength Pulsed UV & Synchronization',
      status: 'Phase 2 (TBD)',
      specification: 'Adds triggered, synchronized pulsing of multiple UV excitation wavelengths (e.g., 4 UV channels around 365–395 nm) timed with camera acquisition.',
      notes: 'Please confirm the exact excitation wavelengths needed for Phase 2.',
    },
    {
      id: '2.2',
      section: '2. Phase 2 — Target: TBD',
      category: 'Measurement',
      item: 'Scattering / Grain Size (~100 µm, 5% target)',
      status: 'Phase 2 (TBD)',
      specification: 'Feasibility study linking NIR optical response to flour granulation (\'finer granulation = more scattering\', target ~5% accuracy around 100 µm).',
      notes: 'Requires a dedicated NIR spectroscopy feasibility study. Please confirm the exact metric and reference samples.',
    },
    {
      id: '3.1',
      section: '3. Open Points & Decisions',
      category: 'Computer',
      item: 'Acquisition PC & Hyperspectral Cube',
      status: 'To Be Determined',
      specification: 'An external computer handles acquisition, calibration, and hyperspectral cube output (spectrum per pixel and image by wavelength). Whether we supply the computer (billed separately) or the client provides a compatible PC is still open.',
      notes: 'Question: Would you like us to quote and provide the acquisition PC (additional cost), or will you supply it? Please also confirm preferred output format (real-time vs. offline).',
    },
    {
      id: '3.2',
      section: '3. Open Points & Decisions',
      category: 'Imaging',
      item: 'Spatial Resolution (X & Y)',
      status: 'Current Plan',
      specification: 'Originally targeted ~5–6 mm (4–5 cm / 8). Final spatial resolution across and along the belt depends on working distance, conveyor speed, and exposure time.',
      notes: 'Please confirm the spatial resolution needed along both axes.',
    },
    {
      id: '3.3',
      section: '3. Open Points & Decisions',
      category: 'Calibration',
      item: 'White / Dark Reference',
      status: 'To Be Determined',
      specification: 'Periodic white and dark reference acquisitions to normalize illumination and spectral response.',
      notes: 'Please confirm whether a reference tile can be scanned between runs.',
    },
    {
      id: '3.4',
      section: '3. Open Points & Decisions',
      category: 'Mechanical',
      item: 'Hardware Envelope & Mounting',
      status: 'To Be Determined',
      specification: 'Preliminary hardware envelope is available in the 3D viewer; final dimensions will be shared once subsystems are locked. Mounting structure is not included unless separately agreed.',
      notes: '',
    },
  ],
};

/* ==========================================================================
   FORMATTING HELPERS
   ========================================================================== */
function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function fmtTrim(n, decimals = 2) {
  if (!Number.isFinite(n)) return '–';
  return Number(n.toFixed(decimals)).toString();
}

function fmtMm(mm) {
  if (!Number.isFinite(mm)) return '–';
  if (mm < 0.1) return `${(mm * 1000).toFixed(1)} µm`;
  if (mm < 10) return `${mm.toFixed(2)} mm`;
  if (mm < 100) return `${mm.toFixed(1)} mm`;
  return `${mm.toFixed(0)} mm`;
}

function fmtFps(fps) {
  if (!Number.isFinite(fps)) return '–';
  return fps < 1000 ? `${fps.toFixed(1)} fps` : `${Math.round(fps)} fps`;
}

function fmtMs(ms) {
  if (!Number.isFinite(ms)) return '–';
  if (ms < 1) return `${ms.toFixed(2)} ms`;
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  if (ms < 100) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function $(id) {
  return document.getElementById(id);
}

/* ==========================================================================
   MAIN CONTROLLER STATE
   ========================================================================== */
const sim = new ConveyorSimulation({ ...DEFAULTS, usb:true, extendedHistory:true });

const appState = {
  activeTab: 'studio',
  advancedMode: false,
  activeDrawer: 'rig',
  drawerCollapsed: false,
  ledPreset: 'baseline',
  ledPresets: { ...BUILTIN_LED_PRESETS },
  syncingControls: false,
  lastDisplayedUvNm: null,
  sceneView: null,
  fallbackRaf: 0,
  fallbackPrevTs: 0,

  // Ray tracing state (OFF by default)
  rtOpen: false,
  rtBackendAvailable: false,
  rtBackendVersion: null,
  rtResolution: '1080p',
  rtPollingTimer: 0,
  rtElapsedTimer: 0,
  rtJobId: null,
  rtStartTs: 0,
  rtOverlayVisible: false,
  rtSplitMode: true,
  rtSplitPct: 50,
  rtActiveImageUrl: '',
  rtActiveFilename: '',
  rtActiveMeta: '',

  // Verification Matrix state
  matrixItems: [],
  matrixSheetUrl: DEFAULT_SHEET_URL,
  matrixStatusFilter: 'all',
  matrixCategoryFilter: 'all',
  matrixQuery: '',

  // External subscribers
  stateListeners: new Set(),
  frameListeners: new Set(),
};

/* ==========================================================================
   DOM REFERENCES (LEICA MONOCHROME CONSOLE)
   ========================================================================== */
const DRAWER_TITLES = {
  rig: 'Rig',
  motion: 'Motion',
  metrics: 'Data',
  target: 'Test target',
  dims: 'Dimensions',
  render: 'Cycles',
};

const dom = {
  // Topbar & Window Switcher
  tabButtons: Array.from(document.querySelectorAll('.win-tab')),
  panelStudio: $('panel-studio'),
  panelMatrix: $('panel-matrix'),
  panelOptics: $('panel-optics'),
  panelThermal: $('panel-thermal'),
  thermalViewportStage: $('thermal-viewport-stage'),
  matrixCountPill: $('matrix-count-pill'),
  backendStatusBadge: $('backend-status-badge'),
  backendStatusText: $('backend-status-text'),
  headerSheetLink: $('header-sheet-link'),
  chkAdvancedMode: $('chk-advanced-mode'),
  menuView: $('menu-view'),
  camPresetMenuBtns: Array.from(document.querySelectorAll('[data-cam-preset]')),

  // Leica Icon Rail & Slide-Out Drawer
  studioLayout: $('studio-layout'),
  railBtns: Array.from(document.querySelectorAll('.rail-btn[data-drawer]')),
  drawerTitle: $('drawer-title'),
  btnDrawerClose: $('btn-drawer-close'),
  btnRailCollapse: $('btn-rail-collapse'),
  drawerPanes: {
    rig: $('drawer-rig'),
    motion: $('drawer-motion'),
    metrics: $('drawer-metrics'),
    target: $('drawer-target'),
    dims: $('drawer-dims'),
    render: $('drawer-render'),
  },

  // Phase switch & compact rows
  phaseSelectTriggers: Array.from(document.querySelectorAll('[data-phase-select]')),
  btnPhase1: $('btn-phase-1'),
  btnPhase2: $('btn-phase-2'),

  // Rig & Motion controls
  slHeight: $('sl-height'),
  spHeight: $('sp-height'),
  heightPresetBtns: Array.from(document.querySelectorAll('[data-height-mm]')),
  beltWidthBtns: Array.from(document.querySelectorAll('[data-belt-mm]')),
  btnLedUpload: $('btn-led-upload'),
  inpLedGlb: $('inp-led-glb'),

  speedZoneBadge: $('speed-zone-badge'),
  lblSpeedCms: $('lbl-speed-cms'),
  slSpeed: $('sl-speed'),
  spSpeed: $('sp-speed'),
  slExp: $('sl-exp'),
  spExp: $('sp-exp'),
  spFps: $('sp-fps'),

  // Simple & Advanced Readouts
  simpleCoverageVal: $('simple-coverage-val'),
  simpleStatusVal: $('simple-status-val'),
  telemetrySimple: $('telemetry-simple'),
  tileDy: $('tile-dy'),
  tileDyVal: $('tile-dy-val'),
  tileDySub: $('tile-dy-sub'),
  tileSlit: $('tile-slit'),
  tileSlitVal: $('tile-slit-val'),
  tileSlitSub: $('tile-slit-sub'),
  tileFps: $('tile-fps'),
  tileFpsVal: $('tile-fps-val'),
  tileFpsSub: $('tile-fps-sub'),
  tileCam: $('tile-cam'),
  tileCamVal: $('tile-cam-val'),
  tileCamSub: $('tile-cam-sub'),
  tileP2Uv: $('tile-p2-uv'),
  tileP2Val: $('tile-p2-val'),
  tileP2Sub: $('tile-p2-sub'),
  uvPills: Array.from(document.querySelectorAll('.uv-pill')),

  // Viewport & Window 2 Stage
  viewportHudStatus: $('viewport-hud-status'),
  cmbRuler: $('cmb-ruler'),
  btnFitDy: $('btn-fit-dy'),
  btnPause: $('btn-pause'),
  btnPauseLabel: $('btn-pause-label'),
  btnReset3d: $('btn-reset-3d'),
  viewportStage: $('viewport-stage'),
  labViewportStage: $('lab-viewport-stage'),
  btnLabCloseup: $('btn-lab-closeup'),
  btnLabEnd: $('btn-lab-end'),
  btnLabOverview: $('btn-lab-overview'),
  btnLabCycles: $('btn-lab-cycles'),
  threeHost: $('three-canvas-host'),
  viewportFallback: $('viewport-fallback'),
  fallbackCanvas: $('fallback-canvas'),
  fallbackMsg: $('fallback-msg'),

  // Cycles Controls & Split-Compare Overlay
  rtModeCaption: $('rt-mode-caption'),
  rtServerBanner: $('rt-server-banner'),
  rtBannerTitle: $('rt-banner-title'),
  rtLiveFieldset: $('rt-live-fieldset'),
  rtSamples: $('rt-samples'),
  rtSamplesVal: $('rt-samples-val'),
  rtSampleChips: Array.from(document.querySelectorAll('[data-rt-samples]')),
  rtBounces: $('rt-bounces'),
  rtBouncesVal: $('rt-bounces-val'),
  rtTransBounces: $('rt-trans-bounces'),
  rtTransBouncesVal: $('rt-trans-bounces-val'),
  rtResBtns: Array.from(document.querySelectorAll('[data-rt-res]')),
  rtResDims: $('rt-res-dims'),
  rtDenoise: $('rt-denoise'),
  rtEnv: $('rt-env'),
  btnRenderCycles: $('btn-render-cycles'),
  rtProgressBox: $('rt-progress-box'),
  rtProgressLabel: $('rt-progress-label'),
  rtProgressPct: $('rt-progress-pct'),
  rtProgressFill: $('rt-progress-fill'),
  rtProgressTime: $('rt-progress-time'),
  btnCancelPoll: $('btn-cancel-poll'),
  rtErrorBox: $('rt-error-box'),
  btnCompareCurrent: $('btn-compare-current'),
  btnSaveLastPng: $('btn-save-last-png'),

  rtOverlay: $('rt-overlay'),
  rtCompareFrame: $('rt-compare-frame'),
  rtOverlayImg: $('rt-overlay-img'),
  rtSplitHandle: $('rt-split-handle'),
  rtLabelLeft: $('rt-label-left'),
  rtLabelRight: $('rt-label-right'),
  rtOverlayMeta: $('rt-overlay-meta'),
  btnOverlaySplit: $('btn-overlay-split'),
  btnOverlayFull: $('btn-overlay-full'),
  btnOverlaySave: $('btn-overlay-save'),
  btnOverlayClose: $('btn-overlay-close'),

  // Window 3 Scope / Verification Matrix
  matrixSheetLink: $('matrix-sheet-link'),
  btnExportCsv: $('btn-export-csv'),
  kpiTotal: $('kpi-total'),
  kpiP1: $('kpi-p1'),
  kpiP2: $('kpi-p2'),
  kpiPlan: $('kpi-plan'),
  kpiTbd: $('kpi-tbd'),
  statusFilterPills: Array.from(document.querySelectorAll('[data-status-filter]')),
  filterCategory: $('filter-category'),
  filterSearch: $('filter-search'),
  matrixTbody: $('matrix-tbody'),
  matrixShowing: $('matrix-showing'),
  matrixSourceNote: $('matrix-source-note'),
};

/* ==========================================================================
   SIMPLE VS. ADVANCED MODE & LEICA ICON RAIL DRAWER
   ========================================================================== */
let headPanel;
// What the Lighting Lab last told about the two heads: their settings and their calculated numbers.
const headState=new Map(), headResults=new Map();
function paintRangeFill(el) {
  if (!el) return;
  const mn = Number(el.min || 0), mx = Number(el.max || 100), v = Number(el.value);
  const pct = mx > mn ? Math.max(0, Math.min(100, (100 * (v - mn)) / (mx - mn))) : 0;
  el.style.setProperty('--fill', pct.toFixed(2) + '%');
}

/** Supplies of both heads. Phase 2 adds the T-Link, which triggers the four colours of the UV head. */
function showDrivers(){
 const two=led=>{const h=headState.get(led);return !h||isHead(h)},all=led=>two(led)?'2 T-Lights, 1 per bar':'1 for both bars';
 $('head-drivers').textContent=sim.metrics.phase===2?(two('nichia')?'2 T-Lights':'1 driver')+' + T-Link':all('nichia');$('nir-drivers').textContent=all('nir');
}
function changeHead(d){
 headState.set(d.led,d);appState.sceneView?.setBarDesign(d);
 const nir=d.led==='nir', prefix=nir?'nir':'head', w=2*d.nLed*ledPoint(d,25).pEl;
 showDrivers();
 $(prefix+'-count').textContent='2 × '+d.nLed+' LEDs';
 $(prefix+'-watts').textContent=w.toFixed(1)+' W';
}
/**
 * The Studio menu (js/studio/panel.js): one set of settings for all 3D views. The view on screen changes over as soon as its programs are built; a hidden
 * one does it when it is opened.
 */
let studio = null;
const headView = () => { try { return headPanel?.frame?.contentWindow?.KinoCamHead ?? null; } catch { return null; } };
const onHeads = () => ['optics', 'thermal'].includes(appState.activeTab);
function initStudio() {
  studio = createStudioPanel({
    host: document.querySelector('.console-shell'), button: $('btn-studio'),
    views: () => ({
      main: appState.sceneView, head: headPanel && { setStudio: (s, o) => headPanel.syncStudio(s, Boolean(o?.quick)) },
      info: () => (onHeads() ? headView() : appState.sceneView)?.studio?.info(),
    }),
    photo: (s, size, tell, alive) => { const v = onHeads() ? headView() : appState.sceneView; if (!v) throw Error('The 3D view is not ready yet'); return v.studio.photo(s, size, tell, alive); },
    sim: host => createSimPanel(host, {
      head: () => headPanel?.frame?.contentWindow ?? null, renderer: () => appState.sceneView?.renderer,
      go: changeTab, wake: () => headPanel?.wake(),
    }),
    onWidth: px => { document.documentElement.style.setProperty('--studio', px + 'px'); headPanel?.syncDock(px); updateViewportSafeRect({ animate: true }); },
  });
}
function setAdvancedMode(enabled) {
  if (enabled && !appState.advancedMode && !headPanel?.isUnlocked()) {
    if (dom.chkAdvancedMode) dom.chkAdvancedMode.checked = false;
    headPanel?.request();
    return;
  }
  if (!enabled) headPanel?.lock();
  appState.advancedMode = Boolean(enabled);
  headPanel?.post();
  document.documentElement.dataset.mode = appState.advancedMode ? 'advanced' : 'simple';
  if (dom.chkAdvancedMode) dom.chkAdvancedMode.checked = appState.advancedMode;
  appState.sceneView?.setSimpleHud?.(!appState.advancedMode);
  updateReadouts(sim.metrics);                              // plain words for clients, the terms of the engineers in Advanced
  if (!appState.advancedMode) {
    ledOpticsCtrl?.leaveAdvanced?.();
    thermalCtrl?.leaveAdvanced?.();
    if (appState.activeTab === 'optics' && appState.cameraPreset === 'labEnd') appState.sceneView?.setPreset('led');
    if ($('menu-pc')) $('menu-pc').open = false;
  }
  if (!appState.advancedMode && appState.activeDrawer === 'render') {
    openDrawer('rig');
  }
}

/** The panel slides over the stage, the picture glides aside (drawer_follow.js). */
let panelFollow = null;
function setDrawerCollapsed(collapsed) {
  appState.drawerCollapsed = Boolean(collapsed);
  dom.studioLayout?.classList.toggle('is-collapsed', appState.drawerCollapsed);
  for (const btn of dom.railBtns) {
    const active = !appState.drawerCollapsed && btn.dataset.drawer === appState.activeDrawer;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function openDrawer(name) {
  if (!dom.drawerPanes[name]) return;
  if (name === 'render' && !appState.advancedMode) {
    headPanel?.request(() => openDrawer('render'));
    return;
  }
  appState.activeDrawer = name;
  appState.rtOpen = name === 'render';
  if (dom.drawerTitle) dom.drawerTitle.textContent = DRAWER_TITLES[name] || name;
  for (const [key, pane] of Object.entries(dom.drawerPanes)) {
    if (!pane) continue;
    const isAct = key === name;
    pane.hidden = !isAct;
    pane.classList.toggle('is-active', isAct);
  }
  setDrawerCollapsed(false);
  syncStagePills();
}

function syncStagePills() {
  const inMotion = appState.activeDrawer === 'motion';
  const lineBtn = $('btn-stage-line-focus');
  const fullBtn = $('btn-exit-detail');
  if (lineBtn) {
    lineBtn.hidden = !inMotion;
    lineBtn.classList.toggle('is-active', appState.cameraPreset === 'belt');
  }
  if (fullBtn) {
    fullBtn.hidden = !inMotion && appState.cameraPreset === 'isometric';
    fullBtn.classList.toggle('is-active', inMotion && appState.cameraPreset === 'isometric');
  }
}

function setActiveCamPresetMenu(presetName) {
  appState.cameraPreset = presetName;
  syncStagePills();
  dom.btnLabCloseup?.classList.toggle('is-active',presetName==='led');
  dom.btnLabEnd?.classList.toggle('is-active',presetName==='labEnd');
  dom.btnLabOverview?.classList.toggle('is-active',presetName==='isometric');
  $('btn-th-closeup')?.classList.toggle('is-active', presetName === 'led');
  $('btn-th-overview')?.classList.toggle('is-active', presetName === 'isometric');
  for (const btn of dom.camPresetMenuBtns) {
    btn.classList.toggle('is-active', btn.dataset.camPreset === presetName);
  }
}

/* ==========================================================================
   TWO-WINDOW LIGHTING SPLIT & TAB SWITCHING
   Window 1 ('studio') = Main rig with mounted illuminators
   Window 2 ('optics') = Dedicated Complex Ray-Traced Lighting Lab
   Window 3 ('matrix') = Scope & Verification Checklist
   ========================================================================== */
function mountViewportInto(targetStage) {
  if (!targetStage || !dom.threeHost) return;
  if (dom.threeHost.parentElement !== targetStage) {
    targetStage.prepend(dom.threeHost);
  }
  if (dom.rtOverlay && dom.rtOverlay.parentElement !== targetStage) {
    targetStage.appendChild(dom.rtOverlay);
  }
}

/**
 * Changes the tab softly: the browser keeps a picture of the old view and blends it into the new one, which is drawn before it is shown. Where that is not
 * possible, or the light heads are still loading, the new view fades in.
 */
let tabWanted = null;                                       // the blend begins with the next frame: until then this tab is on its way
function changeTab(tabName) {
  if (tabName === (tabWanted ?? appState.activeTab)) return; tabWanted = tabName;
  const heads = ['optics', 'thermal'].includes(tabName), soft = document.startViewTransition && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches && (!heads || headPanel?.ready && headView()?.warmed);
  if (!soft) { switchTab(tabName); const to = heads ? headPanel?.frame : tabName === 'matrix' ? dom.panelMatrix : dom.panelStudio; to?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' }); return; }
  const blend = document.startViewTransition(() => { if (tabWanted !== tabName) return; switchTab(tabName, true); if (tabName === 'studio') { panelFollow?.refresh(); try { appState.sceneView?.paint?.(); } catch (e) { console.warn('KinoCam: tab', e); } } });
  for (const p of [blend.ready, blend.finished]) p.catch(() => {});      // a page that is too busy leaves the blend out, the tab has changed all the same
}
/** now: draw the new view before returning. */
function switchTab(tabName, now = false) {
  tabWanted = null;
  const prevTab = appState.activeTab;
  appState.activeTab = tabName;
  const isStudio = tabName === 'studio';
  const isMatrix = tabName === 'matrix';
  const isOptics = tabName === 'optics';
  const isThermal = tabName === 'thermal';

  for (const btn of dom.tabButtons) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  dom.panelStudio.classList.toggle('is-active', isStudio);
  dom.panelStudio.hidden = !isStudio;
  dom.panelMatrix.classList.toggle('is-active', isMatrix);
  dom.panelMatrix.hidden = !isMatrix;
  document.body.classList.toggle('view-scope', isMatrix);
  if (dom.panelOptics) {
    dom.panelOptics.classList.toggle('is-active', isOptics);
    dom.panelOptics.hidden = !isOptics;
  }
  if (dom.panelThermal) {
    dom.panelThermal.classList.toggle('is-active', isThermal);
    dom.panelThermal.hidden = !isThermal;
  }

  const useHead = headPanel?.syncTab(tabName, now);        // after the old panel has gone: the light heads measure the space they get

  if (prevTab === 'optics' && !isOptics) ledOpticsCtrl?.onLeaveLab?.();
  if (prevTab === 'thermal' && !isThermal) thermalCtrl?.onLeave?.();
  dimsCtrl?.onTab?.(tabName);
  if(useHead){appState.sceneView?.stop?.();return}
  if(isStudio)appState.sceneView?.start?.();
  if (isStudio) {
    mountViewportInto(dom.viewportStage);
    // The light heads have their own 3D view, so the machine is still there as it was left.
    appState.sceneView?.setLightingMode?.('simple');
    requestAnimationFrame(() => {
      panelFollow?.refresh();
      appState.sceneView?.resize?.();
      resizeFallbackCanvas();
      syncFloatingWindows();
    });
  } else if (isOptics) {
    mountViewportInto(dom.labViewportStage);
    appState.sceneView?.setLightingMode?.('raytraced');
    ledOpticsCtrl?.onEnterLab?.();
    updateViewportSafeRect({ animate: false, immediate: true });
    if (prevTab !== 'optics') {
      appState.sceneView?.setPreset?.('led');
      dom.btnLabCloseup?.classList.add('is-active');
      dom.btnLabOverview?.classList.remove('is-active');
    }
    requestAnimationFrame(() => {
      appState.sceneView?.resize?.();
      syncFloatingWindows();
    });
  } else if (isThermal) {
    mountViewportInto(dom.thermalViewportStage);
    appState.sceneView?.setLightingMode?.('thermal');
    updateViewportSafeRect({ animate: false, immediate: true });
    if (prevTab !== 'thermal') appState.sceneView?.setPreset?.('led');
    thermalCtrl?.onEnter?.();
    requestAnimationFrame(() => {
      appState.sceneView?.resize?.();
      syncFloatingWindows();
    });
  }
}

let ledOpticsCtrl = null, thermalCtrl = null, dimsCtrl = null;
const floatingWindows = [];

function activeStageEl() {
  if (appState.activeTab === 'optics') return dom.labViewportStage;
  if (appState.activeTab === 'thermal') return dom.thermalViewportStage;
  if (appState.activeTab === 'studio') return dom.viewportStage;
  return null;
}

/** Measure open, non-minimized floating windows on the active 3D stage to compute unobstructed insets. */
function computeStageSafeRect(stage = activeStageEl()) {
  if (!stage) return { left: 0, right: 0, top: 0, bottom: 0 };
  // Only the part that the side panel leaves free counts.
  const box = stage.getBoundingClientRect(), inset = stage._inset || 0;
  const sr = { left: box.left + inset, top: box.top, width: box.width - inset, height: box.height };
  if (sr.width < 120 || sr.height < 120) return { left: 0, right: 0, top: 0, bottom: 0 };
  let left = 0, right = studio?.open && innerWidth > 900 ? Math.min(0.62, (studio.width() + 8) / sr.width) : 0, top = 0, bottom = 0;
  for (const w of stage.querySelectorAll('.fw-window')) {
    if (w.hidden || w.classList.contains('is-min')) continue;
    const r = w.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) continue;
    const x0 = r.left - sr.left, x1 = r.right - sr.left;
    const y0 = r.top - sr.top, y1 = r.bottom - sr.top;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (r.width > sr.width * 0.56 && r.height < sr.height * 0.46) {
      if (cy < sr.height * 0.5) top = Math.max(top, (y1 + 10) / sr.height);
      else bottom = Math.max(bottom, (sr.height - y0 + 10) / sr.height);
    } else if (cx >= sr.width * 0.5) {
      right = Math.max(right, Math.min(0.62, (sr.width - x0 + 10) / sr.width));
    } else {
      left = Math.max(left, Math.min(0.62, (x1 + 10) / sr.width));
    }
  }
  if (top + bottom > 0.58) {
    if (bottom >= top) top = Math.max(0, 0.58 - bottom);
    else bottom = Math.max(0, 0.58 - top);
  }
  return { left, right, top, bottom };
}

let safeRectRaf = 0;
function updateViewportSafeRect({ animate = true, immediate = false } = {}) {
  const apply = () => {
    safeRectRaf = 0;
    appState.sceneView?.setSafeRect?.(computeStageSafeRect(), { animate });
  };
  if (immediate) {
    if (safeRectRaf) { cancelAnimationFrame(safeRectRaf); safeRectRaf = 0; }
    apply();
  } else if (!safeRectRaf) {
    safeRectRaf = requestAnimationFrame(apply);
  }
}

function syncFloatingWindows() {
  for (const w of floatingWindows) w?.sync?.();
  updateViewportSafeRect({ animate: true });
}

/** Tells the 3D labels where the readout in the lower left corner is, so that none lands on it. */
function shareCornerReadout() {
  const el = dom.viewportStage?.querySelector('.stage-telemetry');
  if (!el || !appState.sceneView?.setCornerReadout) return;
  const s = dom.viewportStage.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (!r.width) return;
  appState.sceneView.setCornerReadout({ left: parseFloat(getComputedStyle(el).left) - (panelFollow?.now() || 0), bottom: s.bottom - r.bottom, width: r.width, height: r.height });
}

function reconcileModeToggles() {
  document.documentElement.dataset.mode = appState.advancedMode ? 'advanced' : 'simple';
  if (dom.chkAdvancedMode) dom.chkAdvancedMode.checked = appState.advancedMode;
}

/* ==========================================================================
   TEST TARGETS, LIVE PC SCREEN, PC SPECIFICATION
   ========================================================================== */
const targetLib = createTargetLibrary();
const targetState = {id: 'flour', spatialPx: LINE_PX, flourPv: 5};
const scan = createScanPreview(targetLib, () => sim.metrics);
const figure = createScanFigure($('scan-figure'));
const pcScreen = createPcScreen({
  getMetrics: () => appState.sceneView?.getState?.() || sim.snapshot(),
  getTarget: () => targetLib.get(targetState.id),
  getSpatialPx: () => targetState.spatialPx,
});
// The example mounting frame shares its visibility across all views.
$('chk-frame')?.addEventListener('change', e => {
  appState.sceneView?.setFrameVisible?.(e.target.checked);
  dimsCtrl?.refresh?.();
  syncHeadPanelRig();
});

// Computer menu: required specification and live usage (refreshed while open).
let pcPanelTimer = 0;
function refreshPcPanel() {
  const menu = $('menu-pc'), el = $('pc-panel'), view = appState.sceneView;
  if (!menu?.open || !el) { clearInterval(pcPanelTimer); pcPanelTimer = 0; return; }
  const cfg = view?.getConfig?.()?.pc_indus;
  if (!cfg) { el.textContent = 'Loading the rig…'; return; }
  renderPcPanel(el, view.getState?.() || sim.snapshot(), cfg, targetState.spatialPx);
}
$('menu-pc')?.addEventListener('toggle', () => {
  clearInterval(pcPanelTimer); pcPanelTimer = 0;
  if ($('menu-pc').open) { refreshPcPanel(); pcPanelTimer = setInterval(refreshPcPanel, 500); }
});
function setTarget(id) {
  const view = appState.sceneView;
  const prev = targetState.id;
  $('flour-sigma').disabled = id !== 'flour';
  $('sigma-value').textContent = id==='flour'?Number($('flour-sigma').value).toFixed(1)+' mm':'Flat target';
  targetState.id = id;
  for (const b of document.querySelectorAll('[data-target]')) b.classList.toggle('is-active', b.dataset.target === id);
  const t = targetLib.get(id);
  if ($('target-sub')) $('target-sub').textContent = document.querySelector(`[data-target="${id}"] > span:last-child`)?.textContent.toLowerCase() ?? '';
  if (view) {
    // A printed card is flat: the flour relief returns with the flour.
    if (prev === 'flour' && id !== 'flour') targetState.flourPv = view.getFlourPV?.() ?? 5;
    view.setFlourPV?.(id === 'flour' ? targetState.flourPv : 0);
    view.setBeltTarget?.(t ? t.canvas : null, t?.sizeMM);
  }
  if (id !== 'flour') scan.choose(id);
  pcScreen.reset();
  updateResolutionReadouts();
  scan.update();
  if (id !== 'flour') faceScreen();
}
function faceScreen() {
  appState.sceneView?.setPreset?.('screen');
  setActiveCamPresetMenu('screen');
}
function updateResolutionReadouts(metrics) {
  const m = metrics?.fov_x_mm ? metrics : appState.sceneView?.getState?.() || sim.metrics;
  if (!$('res-dx') || !m?.fov_x_mm) return;
  const dx = m.fov_x_mm / targetState.spatialPx;
  const fps = Math.min(1 / Math.max(m.period_s, 1e-6), m.cam_max_fps || 1e9);
  const um = v => v < .001 ? (v * 1000).toPrecision(2) + ' µm' : v < 1 ? (v * 1000).toFixed(1) + ' µm' : v.toFixed(2) + ' mm';
  $('res-dx').textContent = um(dx);
  $('res-dy').textContent = um(m.step_mm);
  $('res-bar').textContent = `${um(2 * dx)} × ${um(2 * m.step_mm)}`;
  if ($('res-foot')) $('res-foot').textContent = `${um(m.dy_eff_mm)} · ${um(m.dy_mm)}`;
  $('res-line').textContent = `${m.fov_x_mm.toFixed(1)} mm · ${fps.toFixed(0)} fps`;
}
/** Shows what an export is doing. busy: the bar in the menu keeps moving. */
function reportStatus(text, busy = false) {
  const el = $('report-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-busy', busy);
  for (const b of document.querySelectorAll('#menu-report button.tb-menu__item')) b.disabled = busy;
}
/** Runs an export: one at a time, with its state in the menu. */
async function runExport(first, job) {
  if ($('report-status')?.classList.contains('is-busy')) return;
  const view = appState.sceneView;
  if (!view) { reportStatus('The machine is still loading.'); return; }
  reportStatus(first, true);
  try {
    await new Promise(r => setTimeout(r, 40));
    reportStatus(await job(view));
  } catch (err) {
    console.error('KinoCam: export failed', err);
    reportStatus('Export failed: ' + (err?.message || err));
  }
}
/** Today on the clock of the reader, for file names. */
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const exportName = (what, kind) => `KinoCam_${what}_${today()}.${kind === 'xlsx' ? 'xlsx' : 'pdf'}`;
/** Pictures without the example mounting frame. */
function shootWithoutFrame(view, shots, options) {
  const had = Boolean(view.isFrameVisible?.());
  try {
    if (had) view.setFrameVisible(false, { instant: true });
    return view.captureViews?.(shots, options) || [];
  } finally {
    if (had) view.setFrameVisible(true, { instant: true });
  }
}
const DRIVERS = ['External_PC_Group', 't_lights.glb', 'TLight_1', 'TLight_1_Aux', 'TLight_2', 'TLight_2_Aux'];
/** Both stations from the front, the VIS station, the UV head. */
const shootStations = view => shootWithoutFrame(view, stationShots(view), { hide: DRIVERS });

/** PDF / Excel report of the machine as it stands in the viewer. */
function exportMachineReport(kind) {
  return runExport('Collecting numbers and pictures…', async view => {
    const { headNumbers, headTable } = await import('./machine_report.js');
    const [uv, nir] = await Promise.all(['nichia', 'nir'].map(led => headNumbers(led, headState, headResults)));
    const m = view.getState(), pc = pcRequirements(m, view.getConfig().pc_indus, targetState.spatialPx), um = v => v < 1 ? (v * 1000).toFixed(1) + ' µm' : v.toFixed(2) + ' mm';
    const scan = [
      ['Belt', `${Math.round(m.belt_width_mm)} mm wide, ${(m.speed_mm_s / 10).toFixed(2)} cm/s`],
      ['Camera height, objective front to flour', `${m.height_mm} mm`],
      ['Imaged line', `${m.fov_x_mm.toFixed(1)} mm, ${m.belt_coverage_pct.toFixed(0)} % of the belt`],
      ['Exposure', `${+m.exp_ms.toPrecision(4)} ms`],
      ['Lines per second', (1 / m.period_s).toFixed(1)],
      ['Pixel across the belt', um(m.dx_mm)],
      ['Line pitch along the belt', um(m.step_mm)],
      ['Travel during the exposure', um(m.dy_mm)],
      ['Length of flour in one line, slit and travel', um(m.dy_eff_mm)],
      ['Flour not seen between two lines', m.unsampled_mm > 0 ? um(m.unsampled_mm) : 'none'],
      ['Delay from VIS to NIR image', `${pc.delay.toFixed(1)} s`],
    ];
    const pictures = [
      ...shootWithoutFrame(view, [{ name: 'machine', objects: ['Gantry_Z_Carriage', 'LED_Mount_UV', 'LED_Mount_NIR', 'Conveyor_Assembly', 'TLight_1', 'TLight_1_Aux', 'TLight_2', 'TLight_2_Aux', 'Driver_UV', 'Driver_NIR', 'External_PC_Group'], dir: [1, -.485, .575], fill: .88 }]),
      ...shootStations(view),
    ];
    const caption = { machine: 'The machine. The example mounting frame is left out.', both: 'Both stations from the front: VIS camera above the UV head, NIR camera above the NIR head.',
      one: 'VIS station.', head: 'UV head as mounted.' }, high = { machine: 255, both: 215, one: 215, head: 215 };
    const { pdf, xlsx } = buildMachineReport({
      heads: headTable(uv, nir), scan, metrics: m, pc,
      dims: (dimsCtrl?.allTables?.() || []).filter(r => r[0] === 'Instrument').map(r => r.slice(1)),
      snapshots: pictures.map(s => ({ url: s.url, caption: caption[s.name] || '', maxH: high[s.name] || 220 })),
      notes: [
        'Light: ray tracing of the mounted optics with the data of the chosen LEDs at their warm temperature, on a flat line of 50 × 4 mm at the mean flour height, both bars together.',
        'Heat: calculated for a room of 25 °C unless the Thermal tab says otherwise, still air, no fan near the flour.',
        'The 980 nm LED is a placeholder until a type is chosen: its power, light and temperature are estimates.',
        'T-Light: one channel per string of LEDs. There is no public data sheet, its limit of 18 W per channel has to be confirmed.',
        `Flour layer ${view.getConfig().conveyor.flour_thickness_mm} mm with ${(view.getFlourPV?.() ?? 5).toFixed(1)} mm between valleys and peaks.`,
        'Data rates and computer: worked out from the settings above, to be confirmed with the real cameras.',
      ],
    });
    download(kind === 'xlsx' ? xlsx : pdf, exportName('machine_report', kind));
    return (kind === 'xlsx' ? 'Excel workbook' : 'PDF') + ' saved to your downloads.';
  });
}

/** PDF / Excel report of the earlier 24-LED study. */
async function exportStudy(kind) {
  const view = appState.sceneView, status = $('report-status');
  if (!view) { if (status) status.textContent = 'The machine is still loading.'; return; }
  try {
    if (status) status.textContent = 'Loading the earlier study…';
    await loadStudy();
    if (status) status.textContent = 'Solving every design and capturing the views…';
    await new Promise(r => setTimeout(r, 30));
    const m = sim.metrics;
    const lab = ledOpticsCtrl.getState();
    const reportKey = () => [lab.ledChoiceId, lab.band, lab.presetId, lab.filter, filterLabel(),
      sim.metrics.belt_width_mm, thermalCtrl?.state?.powerW, thermalCtrl?.state?.ambientC,
      thermalCtrl?.state?.form, thermalCtrl?.state?.cooling].join('|');
    const before = reportKey();
    const thermal = await thermalCtrl?.getReportData?.();
    const pc = pcRequirements(m, view.getConfig().pc_indus, targetState.spatialPx);
    const headBox = view.objectBoxMM?.(view.getLedHardware('UV').bar);
    // Rig overview fitted on every hardware part without the suggested metal gantry frame.
    const rigParts = ['Gantry_Z_Carriage', 'LED_Mount_UV', 'LED_Mount_NIR', 'Conveyor_Assembly', 'TLight_1', 'TLight_1_Aux', 'TLight_2', 'TLight_2_Aux', 'Phase2_Group', 'External_PC_Group'];
    const shots = shootWithoutFrame(view, [{name: 'isometric', objects: rigParts, dir: [1, -.485, .575], fill: .86},
      headBox ? {name: 'led', objects: [view.getLedHardware('UV').bar], dir: [1, -.34, .42], fill: .74} : 'led']);
    const snapshots = shots.map(s => ({url: s.url, caption: s.name === 'led' ? 'UV head that is mounted now, not part of this study.' : 'The machine today.', maxH: s.name === 'led' ? 210 : 260}));
    const sec = $('th-section');
    if (sec && sec.width > 10 && thermalCtrl?.state?.run) snapshots.push({url: sec.toDataURL('image/jpeg', .9), caption: 'Solved holder cross-section (Thermal tab).', maxH: 140});
    const des = thermalCtrl?.getDesign?.();
    const notes = [
      `Holder: ${des?.form?.label || ''}, cooling ${des?.cooling || ''}. Optic: ${ledOpticsCtrl.getPreset()?.label || ''}.`,
      `Flour reference for the optical study is a 3 mm layer with 5 mm peak-to-valley relief (0.5 to 5.5 mm above the belt). The displayed relief is ${(view.getFlourPV?.() ?? 5).toFixed(1)} mm. Nominal minimum clearances above the mean are 3.5 mm for mirrors and 7.5 mm for glass.`,
      'Each of the four T-Lights supplies one 12-LED bar. The NIR estimate uses 24 emitters at 980 nm per head and assumes 42% efficiency with the reference angular pattern.',
      `UV head uses ${ledOpticsCtrl.getChoice().label}. The reference spectrum peaks at ${ledOpticsCtrl.getChoice().led.peak} nm with ${ledOpticsCtrl.getChoice().led.fwhm} nm FWHM. Transmission through ${filterLabel()} is evaluated per ray.`,
      ledOpticsCtrl.getChoice().led.vf
        ? 'Seoul UV output uses a 25 °C solder reference and measured 1 A ray distributions. Heat includes temperature feedback. Below 200 mA per LED the drive curve is extrapolated. The PCB moves back for filter clearance on close lenses. Filter estimates assume full coverage and exclude plate refraction and reflected heat.'
        : 'Light and heat use the same head drive and reference wall-plug efficiency.',
      'Thermal model: 2D cross-section (uniform along the line), natural convection by channel correlations, generic 30 mm fan curve, generic 120 mm radiator (0.11 K/W).',
      `Two dedicated USB 3.0 controllers. Belt across-line pitch ${(1000*m.dx_mm).toFixed(2)} µm; confirm timing and sustained USB rates in testing.`,
      `Estimated line pitch ${m.step_mm.toFixed(4)} mm, including ${m.dy_mm.toFixed(4)} mm travel over ${m.exp_ms} ms. Total along-belt footprint spans ${m.dy_eff_mm.toFixed(4)} mm. Cycle spacing per UV band ${(m.cycle_pitch_mm ?? m.step_mm).toFixed(4)} mm.`,
      'UV estimates cover the nominal 365 nm channel. Confirm four-wavelength transmission, exposure synchronisation and sustained USB rates on the assembled stations.',
      'T-Light box taken as 60 (X) × 80 (Y) × 40 (Z) mm; KinoCam body 50 × 50 × 140 mm without the objective.',
    ];
    // With the filter fitted, every optic's own transmission goes in the table (their rays load first).
    if (lab.filter) await ledOpticsCtrl.rankWithFilter?.(true);
    if (before !== reportKey()) {
      if (status) status.textContent = 'Settings changed during export. Please run the report again.';
      return;
    }
    const {pdf, xlsx} = buildReport({data: lab.data, choice: ledOpticsCtrl.getChoice(), beltMm: m.belt_width_mm, presetId: lab.presetId,
      filterT: lab.filter ? lab.filterT : null, filter: {on: Boolean(lab.filter), label: filterLabel(), band: lab.band}, filterFor: ledOpticsCtrl.filterFor,
      powerW: thermalCtrl?.state?.powerW ?? HEAD_W, dims: dimsCtrl?.allTables?.() || [], thermal, pc, metrics: m, snapshots, notes});
    const day = today();
    download(kind === 'xlsx' ? xlsx : pdf, `KinoCam_earlier_24_LED_study_${day}.${kind === 'xlsx' ? 'xlsx' : 'pdf'}`);
    if (status) status.textContent = (kind === 'xlsx' ? 'Excel workbook' : 'PDF') + ' saved to your downloads.';
  } catch (err) {
    console.error('KinoCam: report failed', err);
    if (status) status.textContent = 'Report failed: ' + (err?.message || err);
  }
}

/** Box-framed snapshot list: both stations, one station, the LED head close-up. */
function stationShots(view) {
  const d = view.getConfig(), m = view.getState(), k = d.kinocam, o = d.objective;
  const top = m.height_mm + o.pupil_to_mount_mm + k.height_mm + 14, S = d.station_spacing_mm;
  const head = ch => view.objectBoxMM(view.getLedHardware(ch).bar);
  const station = (ch, y) => {
    const b = head(ch) || {min: [-35, y - 30, 3], max: [35, y + 30, 65]};
    return {min: [Math.min(b.min[0], -k.depth_x_mm / 2), Math.min(b.min[1], y - k.width_y_mm / 2 - 15.5), b.min[2]],
      max: [Math.max(b.max[0], k.depth_x_mm / 2), Math.max(b.max[1], y + k.width_y_mm / 2 + 15.5), top]};
  };
  const a = station('UV', 0), b = station('NIR', S), h = head('UV');
  const both = {min: a.min.map((v, i) => Math.min(v, b.min[i])), max: a.max.map((v, i) => Math.max(v, b.max[i]))};
  return [
    {name: 'both', ...both, dir: [1, -.06, .1], fill: .82},
    {name: 'one', ...a, dir: [1, -.62, .3], fill: .84},
    ...(h ? [{name: 'head', objects: [view.getLedHardware('UV').bar], dir: [1, -.34, .42], fill: .74}] : []),
  ];
}

/** Dimensions of the machine with the heads that are mounted now, for the enclosure. */
function exportDims(kind) {
  return runExport('Measuring the mounted heads…', async view => {
    const { headNumbers, mountedDimensions } = await import('./machine_report.js');
    const heads = await Promise.all(['nichia', 'nir'].map(led => headNumbers(led, headState, headResults)));
    const m = view.getState(), rows = mountedDimensions(view, m, heads);
    const caption = { both: 'Both stations from the front, without the example mounting frame.', one: 'VIS station: camera, objective and UV head.', head: 'UV head as mounted.' };
    const { pdf, xlsx } = buildDimsReport({
      rows, heightMm: m.height_mm,
      snapshots: shootStations(view).map(s => ({ url: s.url, caption: caption[s.name] || '', maxH: 200 })),
      notes: [`Mounted now: ${heads[0].name} at the VIS station, ${heads[1].name} at the NIR station. Another head changes these sizes: choose it in the Lighting Lab and export again.`,
        'Not included: industrial PC, LED drivers, example mounting frame, cables.', 'The exact drawings and the STEP file of the UV head are in the Report menu.'],
    });
    download(kind === 'xlsx' ? xlsx : pdf, exportName('dimensions', kind));
    return 'Dimensions ' + (kind === 'xlsx' ? 'workbook' : 'PDF') + ' saved to your downloads.';
  });
}

function wireTargets() {
  $('btn-machine-pdf')?.addEventListener('click', () => exportMachineReport('pdf'));
  $('btn-machine-xlsx')?.addEventListener('click', () => exportMachineReport('xlsx'));
  $('btn-report-pdf')?.addEventListener('click', () => exportStudy('pdf'));
  $('btn-report-xlsx')?.addEventListener('click', () => exportStudy('xlsx'));
  $('btn-dims-pdf')?.addEventListener('click', () => exportDims('pdf'));
  $('btn-dims-xlsx')?.addEventListener('click', () => exportDims('xlsx'));
  for (const b of document.querySelectorAll('[data-target]')) b.addEventListener('click', () => setTarget(b.dataset.target));
  $('btn-target-image')?.addEventListener('click', () => $('inp-target-image').click());
  $('inp-target-image')?.addEventListener('change', async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      await targetLib.setImage(f);
      $('target-image-name').textContent = f.name;
      $('scan-target').querySelector('[value=image]').textContent = 'Loaded image';
      setTarget('image');
    } catch (err) { $('target-image-name').textContent = 'could not read that image'; }
  });
  if ($('spectral-rows')) {
    for (const n of Object.keys(CROP_FPS)) $('spectral-rows').add(new Option(`${Math.round(Number(n) / 4)} bands (${CROP_FPS[n].toFixed(0)} fps)`, n));
    $('spectral-rows').addEventListener('change', e => applyParams({spectral_rows:+e.target.value}));
  }
  $('btn-face-screen')?.addEventListener('click', faceScreen);
}
/** The holder design needs both the scene and the optics profiles. */
function maybeInitThermal() {
  if (!appState.sceneView || !ledOpticsCtrl?.getPreset?.()) return;
  thermalCtrl?.onSceneReady?.(ledOpticsCtrl.getChoice?.()?.P_el_W);
}
/**
 * The earlier study of the 24-LED bars, with its own light and heat model. Only its report and a Cycles picture need it, so it is
 * loaded when one of them is asked for. At the start of the page it would cost 6 MB and some seconds of computing.
 */
let study = null, filterLabel = () => '';
function loadStudy() {
  return study ??= (async () => {
    const [{ createLedOpticsController }, { createThermalController }, filters] =
      await Promise.all([import('./led_optics_ui.js'), import('./thermal_ui.js'), import('./filters.js')]);
    filterLabel = filters.filterLabel;
    const jumpCameraPreset = () => {};                         // its own windows are not on screen
    ledOpticsCtrl = createLedOpticsController({
      getSceneView: () => appState.sceneView,
      getBeltWidthMm: () => sim.metrics.belt_width_mm,
      switchTab,
      jumpCameraPreset,
      onOpticsChanged: () => { thermalCtrl?.onOpticsChanged?.(); },
      beforeUvChange: () => thermalCtrl?.beforeUvChange?.(),
      onUvChange: () => thermalCtrl?.onUvChange?.(),
      // One operating point: the drive power sets the light too.
      getDrivePowerW: () => thermalCtrl?.state?.powerW ?? HEAD_W,
    });
    thermalCtrl = createThermalController({
      getSceneView: () => appState.sceneView,
      getOpticsPreset: () => ledOpticsCtrl?.getPreset?.(),
      getUvSource: () => ledOpticsCtrl?.getState().ledChoiceId,
      jumpCameraPreset,
      onPowerChange: () => ledOpticsCtrl?.onPowerChange?.(),
    });
    if (!await ledOpticsCtrl.init()) throw new Error('the earlier study could not be loaded');
    ledOpticsCtrl.onSceneReady();
    maybeInitThermal();
  })().catch(err => { study = null; throw err; });
}

/* ==========================================================================
   SIMULATION & READOUT SYNC
   ========================================================================== */
function paintSpeed(v) {
  const slider = dom.slSpeed;
  const advanced = appState.advancedMode;
  const value = advanced ? toSlider(v,...SLIDERS.speed_mm_s) : v;
  slider.min = advanced ? 0 : SPEED_TARGET_MIN_MM_S;
  slider.max = advanced ? 1000 : SPEED_TARGET_MAX_MM_S;
  slider.step = advanced ? 1 : .1;
  slider.value = String(value);
  slider.setAttribute('aria-valuetext', (v / 10).toFixed(2)+' cm/s');
  const fill = (Number(slider.value)-Number(slider.min))/(Number(slider.max)-Number(slider.min));
  slider.style.setProperty('--fill', (100*fill)+'%');
  const scale = $('speed-scale').children;
  scale[0].textContent = advanced ? '0.05 cm/s' : '1 cm/s';
  scale[1].textContent = advanced ? '200 cm/s' : '6 cm/s';
  for(const btn of document.querySelectorAll('[data-speed]'))
    btn.setAttribute('aria-pressed',String(Math.abs(v-Number(btn.dataset.speed))<.05));
}

function motionView(preset) {
  updateViewportSafeRect({ immediate: true });
  appState.sceneView?.setPreset?.(preset);
  setActiveCamPresetMenu(preset);
}


function syncHeadPanelRig() {
  if (!headPanel?.syncRig) return;
  const m = sim.metrics;
  headPanel.syncRig({
    belt_width_mm: m.belt_width_mm,
    height_mm: m.height_mm,
    speed_mm_s: m.speed_mm_s,
    phase: m.phase,
    animated: sim.animated,
    showFrame: Boolean($('chk-frame')?.checked),
    flour_pv_mm: Number($('flour-sigma')?.value ?? 5),
  });
}

function applyParams(patch, { syncControls = false } = {}) {
  const before = sim.metrics;
  const prevPhase = before.phase, oldSpeed = before.speed_mm_s;
  if (patch.cam_max_fps != null && patch.requested_fps == null)
    patch = {...patch, requested_fps: patch.cam_max_fps};
  const metrics = appState.sceneView?.setParams
    ? appState.sceneView.setParams(patch)
    : sim.setParams(patch);
  if (metrics.step_mm !== before.step_mm || metrics.dy_mm !== before.dy_mm ||
      metrics.height_mm !== before.height_mm || metrics.belt_width_mm !== before.belt_width_mm ||
      metrics.phase !== prevPhase) pcScreen.reset();
  // Looking at the line (belt or LED view, or zoomed in on it by hand), a speed
  // change fits the ruler to the new Δy FIRST, then smoothly reframes the line view.
  if (oldSpeed !== metrics.speed_mm_s && appState.activeTab === 'studio' && $('motion-auto').checked &&
      (['belt', 'led'].includes(appState.cameraPreset) || appState.sceneView?.isBeltCutaway?.() ||
       appState.sceneView?.lineInView?.() || appState.sceneView?.opticsInView?.('uv'))) {
    const fitted = appState.sceneView?.fitRulerToDy?.();
    if (fitted) ensureRulerOption(fitted);
    motionView('belt');
  }
  if (syncControls) {
    syncControlsFromMetrics(metrics);
  }

  updatePhaseUI(metrics.phase);
  updateReadouts(metrics);
  if (patch.belt_width_mm !== undefined) {
    ledOpticsCtrl?.onBeltWidthChange();
  }
  syncHeadPanelRig();
  emitStateChange(metrics, prevPhase !== metrics.phase);
  return metrics;
}

function syncControlsFromMetrics(m) {
  appState.syncingControls = true;
  try {
    // Camera Height (200-400 mm <-> 20.0-40.0 cm)
    dom.slHeight.value = String(Math.round(m.height_mm));
    paintRangeFill(dom.slHeight);
    dom.spHeight.value = (m.height_mm / 10).toFixed(1);
    updateHeightPresetHighlights(m.height_mm);

    // Belt width (40 / 50 mm)
    for (const btn of dom.beltWidthBtns) {
      const active = Number(btn.dataset.beltMm) === Math.round(m.belt_width_mm);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    dom.spSpeed.value = m.speed_mm_s.toFixed(2);
    paintSpeed(m.speed_mm_s);

    // Exposure log slider + spinbox
    if (document.activeElement !== dom.spExp) dom.spExp.value = expText(m.exp_ms);
    dom.slExp.value = String(toSlider(m.exp_ms, SLIDERS.exp_ms[0], SLIDERS.exp_ms[1]));
    paintRangeFill(dom.slExp);
    paintRangeFill($('flour-sigma'));
    paintRangeFill(dom.rtSamples);
    paintRangeFill(dom.rtBounces);
    paintRangeFill(dom.rtTransBounces);

    if (dom.spFps) dom.spFps.value = String(m.requested_fps || 0);
    if ($('spectral-rows')) $('spectral-rows').value = String(m.spectral_rows);

    // Ruler dropdown
    ensureRulerOption(m.ruler_mm);
  } finally {
    appState.syncingControls = false;
  }
}

const expText = ms => String(+ms.toPrecision(5));

function updateHeightPresetHighlights(heightMm) {
  for (const btn of dom.heightPresetBtns) {
    const target = Number(btn.dataset.heightMm);
    btn.classList.toggle('is-active', Math.abs(heightMm - target) <= 1.2);
  }
}

function updatePhaseUI(phase) {
  const isP2 = phase === 2;
  document.documentElement.dataset.phase = String(phase);

  $('phase-light').textContent = isP2 ? '4 pulsed UV + NIR' : 'UV 365 + NIR 980 nm'; showDrivers();

  dom.btnPhase1.classList.toggle('is-active', !isP2);
  dom.btnPhase1.setAttribute('aria-pressed', String(!isP2));
  dom.btnPhase2.classList.toggle('is-active', isP2);
  dom.btnPhase2.setAttribute('aria-pressed', String(isP2));

  if (dom.tileP2Uv) dom.tileP2Uv.hidden = !isP2;
  $('lab-phase-note').hidden = !isP2;
  if (isP2) {
    updateActiveUvPill(sim.active_uv_nm);
  }
}

function updateActiveUvPill(uvNm) {
  if (appState.lastDisplayedUvNm === uvNm) return;
  appState.lastDisplayedUvNm = uvNm;
  for (const pill of dom.uvPills) {
    pill.classList.toggle('is-active', Number(pill.dataset.uvNm) === uvNm);
  }
}

function updateReadouts(m) {
  queueMicrotask(() => updateResolutionReadouts(m));
  scan.update();
  figure.update(m, sim.animated);
  $('motion-dx').textContent = (m.dx_mm * 1000).toFixed(2) + ' µm';
  $('data-dx').textContent = $('motion-dx').textContent;
  if ($('crop-timing')) {
    $('crop-timing').textContent = m.readout_fps.toFixed(1) + ' fps max · ' +
      (1 / m.period_s).toFixed(1) + ' fps active';
  }
  paintSpeed(m.speed_mm_s);
  $('motion-dy').textContent = 'Δy  ' + fmtMm(m.dy_mm);
  $('motion-pitch').textContent = $('motion-step').textContent = fmtMm(m.step_mm);
  $('motion-fps').textContent = (1/m.period_s).toFixed(1)+' fps';
  $('motion-gap').textContent = m.unsampled_mm > 0 ? fmtMm(m.unsampled_mm)+' unscanned' : 'Continuous coverage';
  $('motion-gap').classList.toggle('has-gap', m.unsampled_mm > 0);
  const inTarget = m.speed_mm_s >= SPEED_TARGET_MIN_MM_S && m.speed_mm_s <= SPEED_TARGET_MAX_MM_S;
  dom.lblSpeedCms.textContent = `${(m.speed_mm_s / 10).toFixed(2)} cm/s`;
  if (dom.speedZoneBadge) {
    dom.speedZoneBadge.textContent = inTarget ? '1–6 cm/s' : 'Out of range';
    dom.speedZoneBadge.classList.toggle('dot-tag--ok', inTarget);
    dom.speedZoneBadge.classList.toggle('dot-tag--out', !inTarget);
  }

  updateHeightPresetHighlights(m.height_mm);

  const pct = m.belt_coverage_pct;
  const slitState = pct < 100 ? 'warn' : 'ok';

  // Simple Mode Client Readouts (clean, zero formulas)
  if (dom.simpleCoverageVal) {
    dom.simpleCoverageVal.textContent = `${pct.toFixed(0)}%`;
    dom.simpleCoverageVal.className = `kpi-line__val ${slitState === 'warn' ? 'is-warn' : 'is-ok'}`;
  }
  if (dom.simpleStatusVal) {
    dom.simpleStatusVal.textContent = m.unsampled_mm > 0 ? fmtMm(m.unsampled_mm) + ' not seen' : 'None';
    dom.simpleStatusVal.className = `kpi-line__val ${m.unsampled_mm > 0 ? 'is-bad' : 'is-ok'}`;
  }
  if (dom.telemetrySimple) {
    dom.telemetrySimple.textContent =
      appState.advancedMode ? `${Math.round(m.belt_width_mm)} mm · ${(m.speed_mm_s / 10).toFixed(2)} cm/s · Δy ${fmtMm(m.dy_mm)}`
        : `Belt ${Math.round(m.belt_width_mm)} mm · ${(m.speed_mm_s / 10).toFixed(2)} cm/s · a line every ${fmtMm(m.step_mm)}`;
  }

  // Advanced Optical Metrology Rows
  dom.tileDy.dataset.state = 'ok';
  dom.tileDyVal.textContent = fmtMm(m.dy_mm);
  dom.tileDySub.textContent = `${(m.dy_mm * 1000).toFixed(0)} µm · Eff. ${fmtMm(m.dy_eff_mm)}`;

  dom.tileSlit.dataset.state = slitState;
  dom.tileSlitVal.textContent = `${m.fov_x_mm.toFixed(1)} mm (${pct.toFixed(0)}%)`;
  dom.tileSlitSub.textContent = `Belt ${Math.round(m.belt_width_mm)} mm · ${pct.toFixed(0)}% coverage`;

  dom.tileFps.dataset.state = 'ok';
  dom.tileFpsVal.textContent = fmtFps(m.req_fps);
  dom.tileFpsSub.textContent = `${fmtMs(m.exp_ms)} line period`;

  dom.tileCam.dataset.state = m.unsampled_mm > 0 ? 'bad' : 'ok';
  dom.tileCamVal.textContent = (1/m.period_s).toFixed(2) + ' fps';
  dom.tileCamSub.textContent = (m.unsampled_mm > 0 ? fmtMm(m.unsampled_mm)+' uncovered' : 'Full Y coverage') +
    ' · shutter idle ' + fmtMs(Math.max(0, 1000*m.period_s - m.exp_ms));

  if (m.phase === 2 && m.cycle_pitch_mm !== null) {
    dom.tileP2Val.textContent = fmtMm(m.cycle_pitch_mm);
    dom.tileP2Sub.textContent = `${fmtMm(m.inter_wavelength_shift_mm)} / channel`;
  }

  if (dom.viewportHudStatus) {
    dom.viewportHudStatus.classList.toggle('is-warn', m.unsampled_mm > 0);
    dom.viewportHudStatus.textContent =
      `· FOV ${m.fov_x_mm.toFixed(1)} mm · ${fmtFps(1/m.period_s)} · ` +
      (m.unsampled_mm > 0 ? 'Unscanned intervals' : 'Continuous coverage');
  }
}

function ensureRulerOption(rulerMm) {
  let matched = null;
  for (const opt of dom.cmbRuler.options) {
    if (Math.abs(Number(opt.value) - rulerMm) < 1e-6) {
      matched = opt;
      break;
    }
  }
  if (!matched) {
    const opt = document.createElement('option');
    opt.value = String(rulerMm);
    opt.textContent = `${fmtTrim(rulerMm, 2)} mm`;
    dom.cmbRuler.insertBefore(opt, Array.from(dom.cmbRuler.options).find(o => Number(o.value) > rulerMm) || null);
    matched = opt;
  }
  dom.cmbRuler.value = matched.value;
}

function handleSimFrame(snapshot) {
  if (snapshot.phase === 2) {
    updateActiveUvPill(snapshot.active_uv_nm);
  }
  pcScreen.onFrame(snapshot);
  for (const fn of appState.frameListeners) {
    try {
      fn(snapshot);
    } catch (err) {
      console.error('KinoCam frame listener error:', err);
    }
  }
}

function emitStateChange(metrics, phaseChanged) {
  const payload = getPublicState();
  for (const fn of appState.stateListeners) {
    try {
      fn(payload);
    } catch (err) {
      console.error('KinoCam state listener error:', err);
    }
  }
  window.dispatchEvent(new CustomEvent('kinocam:state-change', { detail: payload }));
  if (phaseChanged) {
    window.dispatchEvent(new CustomEvent('kinocam:phase-change', { detail: { phase: metrics.phase } }));
  }
}

function getPublicState() {
  return {
    metrics: sim.metrics,
    snapshot: sim.snapshot(),
    led_preset: appState.ledPreset,
    camera: getCurrentCameraState(),
    ray_tracing_open: appState.rtOpen,
    cycles_available: appState.rtBackendAvailable,
  };
}

/* ==========================================================================
   3D VIEWPORT MOUNTING (scene3d.js) + GRACEFUL 2D FALLBACK
   ========================================================================== */
async function mountScene3D() {
  try {
    const mod = await import('./scene3d.js');
    const factory = mod.createScene3D || mod.initScene3D || mod.default;
    if (typeof factory !== 'function') {
      throw new Error('scene3d.js does not export createScene3D');
    }
    const view = await factory(dom.threeHost, {
      simulation: sim,
      params: { ...DEFAULTS },
      preset: 'isometric',
      inset: panelFollow?.goal() || 0,
      showFrame: $('chk-frame').checked,
      onProgress: showLoading,
      onFrame: handleSimFrame,
      onPreset: setActiveCamPresetMenu,
      onTurntable: on => { $('btn-turntable').classList.toggle('is-active', on); $('btn-turntable').setAttribute('aria-pressed', String(on)); },
      onFallback: (file) => {
        console.info(`KinoCam 3D: procedural proxy used for ${file}`);
      },
    });
    attachSceneView(view);
    showLoading(null);
  } catch (err) {
    showLoading(null);
    console.warn('KinoCam UI: Three.js viewport unavailable, using live schematic fallback.', err);
    dom.fallbackMsg.textContent = /WebGL/i.test(err?.message)
      ? 'This browser has no 3D graphics (WebGL 2). The scan is shown as a drawing.'
      : 'The 3D view could not be loaded. The scan is shown as a drawing.';
    startFallbackLoop();
    new ResizeObserver(resizeFallbackCanvas).observe(dom.viewportFallback);
  }
}

/** Progress while the machine loads, 0 to 1. null: done, the veil fades away. */
function showLoading(p) {
  const veil = $('stage-loader');
  if (!veil) return;
  if (p === null) {
    veil.classList.add('is-done');
    setTimeout(() => veil.remove(), 700);
    return;
  }
  $('stage-loader-fill').style.width = Math.round(100 * p) + '%';
  if (p >= 1) $('stage-loader-text').textContent = 'Switching on the light';
}

function attachSceneView(view) {
  appState.sceneView = view;
  for(const cfg of headState.values())view.setBarDesign(cfg);
  stopFallbackLoop();
  dom.viewportFallback.hidden = true;
  view.setParams?.(sim.metrics);
  view.setAnimated?.(sim.animated);
  view.setFrameVisible?.($('chk-frame').checked);
  view.setSimpleHud?.(!appState.advancedMode);
  view.setLightingMode?.(appState.activeTab === 'optics' ? 'raytraced' : appState.activeTab === 'thermal' ? 'thermal' : 'simple');
  (view.setFlourPV || view.setFlourSigma)?.call(view, Number($('flour-sigma').value));
  view.setInset?.(panelFollow?.now() || 0, panelFollow?.goal() || 0);
  if(appState.activeTab==='optics')view.setPreset?.('led',true);
  view.resize?.();
  ledOpticsCtrl?.onSceneReady();
  maybeInitThermal();
  dimsCtrl?.onSceneReady?.(view);
  shareCornerReadout();
  // the light heads load quietly behind the machine, so their tabs open at once. Not on phones and small computers: they load them when they are asked for
  if (innerWidth > 900 && (navigator.deviceMemory ?? 8) >= 8) setTimeout(() => (window.requestIdleCallback ?? setTimeout)(() => headPanel?.wake(), { timeout: 4000 }), 2500);
  setTimeout(() => studio?.start(), 1200);                  // the picture settings of last time, once the machine is on screen
  try {
    pcScreen.attach(view);
    if ($('menu-pc')?.open) refreshPcPanel();
    if (targetState.id !== 'flour') setTarget(targetState.id);
  } catch (err) { console.warn('KinoCam: PC screen unavailable', err); }
}

function getCurrentCameraState() {
  if (appState.sceneView?.getCameraState) {
    try {
      const c = appState.sceneView.getCameraState();
      if (c && Array.isArray(c.position) && Array.isArray(c.target)) {
        return { position: c.position, target: c.target, fov: Number(c.fov) || 22 };
      }
    } catch { /* fall through */ }
  }
  return {
    position: [1.45, -0.62, 0.72],
    target: [0.0, 0.08, 0.105],
    fov: 22,
  };
}

/* ==========================================================================
   GRACEFUL 2D LIVE SCHEMATIC FALLBACK (ONLY WHEN scene3d.js IS ABSENT)
   ========================================================================== */
function resizeFallbackCanvas() {
  if (appState.sceneView || dom.viewportFallback.hidden) return;
  const rect = dom.viewportFallback.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  dom.fallbackCanvas.width = Math.round(rect.width * dpr);
  dom.fallbackCanvas.height = Math.round(rect.height * dpr);
  drawFallbackFrame(sim.snapshot());
}

function startFallbackLoop() {
  dom.viewportFallback.hidden = false;
  resizeFallbackCanvas();
  if (appState.fallbackRaf) return;
  appState.fallbackPrevTs = 0;
  const tick = (now) => {
    appState.fallbackRaf = requestAnimationFrame(tick);
    const dt = appState.fallbackPrevTs ? Math.min(0.1, (now - appState.fallbackPrevTs) / 1000) : 0;
    appState.fallbackPrevTs = now;
    const snap = dt > 0 ? sim.step(dt,true) : sim.snapshot();
    handleSimFrame(snap);
    drawFallbackFrame(snap);
  };
  appState.fallbackRaf = requestAnimationFrame(tick);
}

function stopFallbackLoop() {
  if (appState.fallbackRaf) {
    cancelAnimationFrame(appState.fallbackRaf);
    appState.fallbackRaf = 0;
  }
}

function drawFallbackFrame(s) {
  const canvas = dom.fallbackCanvas;
  const ctx = canvas.getContext('2d');
  if (!ctx || canvas.width < 2 || canvas.height < 2) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.width / dpr;
  const h = canvas.height / dpr;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Dark optical studio backdrop
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  bg.addColorStop(0, '#162336');
  bg.addColorStop(1, '#0b111b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Split into Left: Front Optical Projection (FOV_X vs Belt) & Right: Top-Down Belt Δy Strip Stream
  const pad = 28;
  const topY = 66;
  const availH = Math.max(180, h - topY - 40);
  const leftW = Math.min(380, Math.max(240, w * 0.38));
  const rightX = pad + leftW + 24;
  const rightW = Math.max(220, w - rightX - pad);

  // ---- Panel A: Optical Front Projection (16 mm f/4 cone & true FOV_X vs belt) ----
  const cx = pad + leftW / 2;
  const beltY = topY + availH - 50;
  const pxPerMmZ = (availH - 110) / 420;
  const pxPerMmX = (leftW - 60) / 84;
  const lensY = beltY - s.height_mm * pxPerMmZ;

  // Frame
  ctx.fillStyle = 'rgba(13, 21, 34, 0.72)';
  ctx.strokeStyle = 'rgba(148, 174, 214, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(pad, topY, leftW, availH, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#9aabc4';
  ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Front Optical Projection · H = ${(s.height_mm / 10).toFixed(1)} cm (16 mm)`, pad + 12, topY + 20);

  // Collection fan from lens pupil to projected FOV_X on belt
  const halfFovPx = (s.fov_x_mm / 2) * pxPerMmX;
  const halfBeltPx = (s.belt_width_mm / 2) * pxPerMmX;
  const uvColor = s.phase === 2 ? s.active_uv_color : '#8b5cf6';

  ctx.fillStyle = s.phase === 2 ? 'rgba(124, 58, 237, 0.24)' : 'rgba(139, 92, 246, 0.22)';
  ctx.beginPath();
  ctx.moveTo(cx - 5, lensY);
  ctx.lineTo(cx + 5, lensY);
  ctx.lineTo(cx + halfFovPx, beltY);
  ctx.lineTo(cx - halfFovPx, beltY);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = uvColor;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Camera + objective body
  ctx.fillStyle = '#1f2d42';
  ctx.strokeStyle = '#6c7f9c';
  ctx.fillRect(cx - 24, lensY - 48, 48, 34);
  ctx.strokeRect(cx - 24, lensY - 48, 48, 34);
  ctx.fillStyle = '#111926';
  ctx.fillRect(cx - 11, lensY - 14, 22, 14);
  ctx.strokeRect(cx - 11, lensY - 14, 22, 14);

  // Conveyor flour surface (belt width 40/50 mm)
  ctx.fillStyle = '#e7d7b9';
  ctx.fillRect(cx - halfBeltPx, beltY, halfBeltPx * 2, 7);
  ctx.fillStyle = '#33465e';
  ctx.fillRect(cx - halfBeltPx - 7, beltY - 2, 7, 13);
  ctx.fillRect(cx + halfBeltPx, beltY - 2, 7, 13);

  // True projected slit line on belt
  ctx.strokeStyle = uvColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - halfFovPx, beltY - 1);
  ctx.lineTo(cx + halfFovPx, beltY - 1);
  ctx.stroke();

  // Labels
  ctx.fillStyle = '#e8eef7';
  ctx.font = '600 11px "Cascadia Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`Line ${s.fov_x_mm.toFixed(1)} mm`, cx, beltY + 23);
  ctx.fillStyle = '#9aabc4';
  ctx.fillText(`Belt ${s.belt_width_mm} mm (${s.belt_coverage_pct.toFixed(0)} %)`, cx, beltY + 39);

  // ---- Panel B: Top-Down Moving Belt & Push-Broom Δy Slices ----
  ctx.fillStyle = 'rgba(13, 21, 34, 0.72)';
  ctx.strokeStyle = 'rgba(148, 174, 214, 0.16)';
  ctx.beginPath();
  ctx.roundRect(rightX, topY, rightW, availH, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#9aabc4';
  ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    `Push-Broom Belt Preview · Phase ${s.phase}${s.phase === 2 ? ` (${s.active_uv_nm} nm active)` : ' (365 nm CW)'}`,
    rightX + 12,
    topY + 20,
  );

  const beltRectX = rightX + 24;
  const beltRectW = rightW - 48;
  const beltRectH = Math.min(140, availH * 0.42);
  const beltRectY = topY + (availH - beltRectH) / 2 + 8;

  // Belt bed
  ctx.fillStyle = '#212d3d';
  ctx.fillRect(beltRectX, beltRectY - 10, beltRectW, beltRectH + 20);
  ctx.fillStyle = '#d9cab0';
  ctx.fillRect(beltRectX, beltRectY, beltRectW, beltRectH);

  // Slit line at 22% from left, motion left -> right (+Y)
  const slitX = beltRectX + beltRectW * 0.22;
  const mmToPx = (beltRectW * 0.74) / Math.max(s.ruler_mm, 0.1);
  const slitH = Math.min(beltRectH + 14, beltRectH * Math.min(1.15, s.belt_coverage_ratio));
  const slitTop = beltRectY + (beltRectH - slitH) / 2;

  // Finalized slices
  for (const sl of s.slices) {
    const x0 = slitX + sl.y0_mm * mmToPx;
    const x1 = slitX + sl.y1_mm * mmToPx;
    if (x0 > beltRectX + beltRectW) continue;
    const wPx = Math.max(1.5, Math.min(beltRectX + beltRectW, x1) - x0);
    ctx.fillStyle = s.phase === 2 ? sl.color : '#06b6d4';
    ctx.globalAlpha = 0.62;
    ctx.fillRect(x0, slitTop, wPx, slitH);
  }
  ctx.globalAlpha = 1;

  // Unscanned red gaps when FPS-limited
  if (s.limited) {
    for (const gap of s.gaps) {
      const x0 = slitX + (gap.y0_mm + s.dy_slit_mm / 2) * mmToPx;
      const x1 = slitX + (gap.y1_mm - s.dy_slit_mm / 2) * mmToPx;
      if (x1 <= x0) continue;
      if (x0 > beltRectX + beltRectW) continue;
      const wPx = Math.max(1.5, Math.min(beltRectX + beltRectW, x1) - x0);
      ctx.fillStyle = 'rgba(255, 95, 95, 0.72)';
      ctx.fillRect(x0, slitTop, wPx, slitH);
    }
  }

  // Active exposure sweep
  if (s.exposure_open && s.sweep_mm > 0) {
    const swPx = Math.max(2, Math.min(beltRectX + beltRectW - slitX, s.sweep_mm * mmToPx));
    ctx.fillStyle = s.phase === 2 ? s.active_uv_color : '#38bdf8';
    ctx.globalAlpha = 0.9;
    ctx.fillRect(slitX, slitTop, swPx, slitH);
    ctx.globalAlpha = 1;
  }

  // Slit beam line
  ctx.strokeStyle = uvColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(slitX, slitTop - 4);
  ctx.lineTo(slitX, slitTop + slitH + 4);
  ctx.stroke();

  // Yellow Δy dimension bar
  const dyPx = clamp(s.dy_mm * mmToPx, 4, beltRectW * 0.65);
  const dimY = beltRectY + beltRectH + 28;
  ctx.strokeStyle = '#ffda47';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(slitX, dimY);
  ctx.lineTo(slitX + dyPx, dimY);
  ctx.stroke();
  ctx.fillStyle = '#ffda47';
  ctx.font = '600 11px "Cascadia Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`Δy = ${fmtMm(s.dy_mm)}`, slitX, dimY + 16);

  ctx.restore();
}

/* ==========================================================================
   LED OPTICS MODULAR PRESET LOADER
   ========================================================================== */
async function loadOptionalLedProfiles() {
  const candidates = ['./config/led_optics_profiles.json', '../config/led_optics_profiles.json'];
  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const json = await res.json();
      const list = Array.isArray(json) ? json : json.presets || json.profiles || [];
      for (const entry of list) {
        const id = entry.id || entry.name;
        if (!id) continue;
        appState.ledPresets[id] = {
          label: entry.label || id,
          glb: entry.glb || entry.model || null,
          note: entry.note || entry.description || `External LED optics profile (${id})`,
        };
        if (dom.selLedPreset && !Array.from(dom.selLedPreset.options).some((o) => o.value === id)) {
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = appState.ledPresets[id].label;
          dom.selLedPreset.appendChild(opt);
        }
      }
      break;
    } catch { /* Optional config file not present yet */ }
  }
}

async function applyLedPreset(presetId) {
  appState.ledPreset = presetId;
  const preset = appState.ledPresets[presetId] || BUILTIN_LED_PRESETS.baseline;
  if (dom.ledPresetNote) dom.ledPresetNote.textContent = preset.note;

  if (appState.sceneView?.swapLEDBar) {
    try {
      if (preset.glb) {
        await appState.sceneView.swapLEDBar('UV', preset.glb);
      } else {
        await appState.sceneView.swapLEDBar('UV', null);
      }
    } catch (err) {
      if (dom.ledPresetNote) {
        dom.ledPresetNote.textContent =
          `${preset.note} (3D mesh swap skipped: ${err?.message || 'asset unavailable'})`;
      }
    }
  }
  window.dispatchEvent(new CustomEvent('kinocam:led-preset-change', { detail: { id: presetId, preset } }));
}

/* ==========================================================================
   COLLAPSIBLE RAY TRACING MENU (OFF BY DEFAULT) & BLENDER CYCLES API
   ========================================================================== */
function setRayTracingDrawerOpen(open) {
  if (open && !appState.advancedMode) return headPanel?.request(() => setRayTracingDrawerOpen(true));
  appState.rtOpen = Boolean(open);
  if (appState.rtOpen) {
    if (appState.activeTab !== 'studio') switchTab('studio');
    openDrawer('render');
  } else if (appState.activeDrawer === 'render') {
    setDrawerCollapsed(true);
  }
}

async function checkCyclesHealth() {
  // Published Pages and file:// copies have no local Blender bridge.
  if (location.protocol === 'file:' || location.hostname.endsWith('.github.io')) {
    setCyclesBackendState(false, null);
    return;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('/api/health', { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const available = Boolean(data.blender_available ?? data.cycles_available ?? data.ok);
    const version = data.version || data.blender_version || '5.3.1';
    setCyclesBackendState(available, version);
  } catch {
    setCyclesBackendState(false, null);
  } finally {
    clearTimeout(timeout);
  }
}

function setCyclesBackendState(available, version) {
  appState.rtBackendAvailable = available;
  appState.rtBackendVersion = version;
  if (dom.rtLiveFieldset) dom.rtLiveFieldset.disabled = !available;
  // Blender renders only with the local server. Everywhere else the Rendering menu does this work, so there is no button for it
  const rail = document.querySelector('.rail-btn[data-drawer="render"]'); if (rail) rail.hidden = !available; if (!available && appState.activeDrawer === 'render') openDrawer('rig');

  if (available) {
    if (dom.backendStatusBadge) {
      dom.backendStatusBadge.className = 'status-led is-cycles';
      dom.backendStatusBadge.title = `WebGL2 · Blender ${version} Cycles Ready`;
    }
    if (dom.backendStatusText) dom.backendStatusText.textContent = `Cycles ${version} Ready`;
    if (dom.rtModeCaption) dom.rtModeCaption.textContent = `Blender ${version} Cycles CPU connected`;
    if (dom.rtServerBanner) dom.rtServerBanner.className = 'rt-status rt-status--live';
    if (dom.rtBannerTitle) dom.rtBannerTitle.textContent = `Cycles ${version} Ready`;
  } else {
    if (dom.backendStatusBadge) {
      dom.backendStatusBadge.className = 'status-led is-static';
      dom.backendStatusBadge.title = 'WebGL2 · Static Mode (live Cycles renders need the local server)';
    }
    if (dom.backendStatusText) dom.backendStatusText.textContent = 'Static Mode';
    if (dom.rtModeCaption) dom.rtModeCaption.textContent = 'Live Cycles renders need the local server (launch.bat)';
    if (dom.rtServerBanner) dom.rtServerBanner.className = 'rt-status rt-status--static';
    if (dom.rtBannerTitle) dom.rtBannerTitle.textContent = 'Static Mode';
  }
}

function setRtResolution(resKey) {
  const key = RESOLUTION_MAP[resKey] ? resKey : '1080p';
  appState.rtResolution = key;
  for (const btn of dom.rtResBtns) {
    const active = btn.dataset.rtRes === key;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  dom.rtResDims.textContent = RESOLUTION_MAP[key].label;
}

function updateRtSamplesUI(val) {
  const spp = clamp(Math.round(Number(val) || 64), 16, 512);
  dom.rtSamples.value = String(spp);
  dom.rtSamplesVal.textContent = `${spp} spp`;
  for (const chip of dom.rtSampleChips) {
    chip.classList.toggle('is-active', Number(chip.dataset.rtSamples) === spp);
  }
}

function stopCyclesPolling() {
  if (appState.rtPollingTimer) {
    clearTimeout(appState.rtPollingTimer);
    appState.rtPollingTimer = 0;
  }
  if (appState.rtElapsedTimer) {
    clearInterval(appState.rtElapsedTimer);
    appState.rtElapsedTimer = 0;
  }
  appState.rtJobId = null;
  dom.btnRenderCycles.disabled = !appState.rtBackendAvailable;
}

function showRtError(msg) {
  dom.rtErrorBox.textContent = msg;
  dom.rtErrorBox.hidden = !msg;
}

async function triggerCyclesRender() {
  if (!appState.rtBackendAvailable) return;
  stopCyclesPolling();
  showRtError('');

  const m = sim.metrics;
  const snap = sim.snapshot();
  const renderState = appState.sceneView?.getRenderState
    ? appState.sceneView.getRenderState()
    : null;
  const cam = renderState
    ? { position: renderState.cam_pos, target: renderState.cam_target, fov: renderState.cam_fov }
    : getCurrentCameraState();

  const samples = clamp(Number(dom.rtSamples.value) || 64, 16, 512);
  const maxBounces = clamp(Number(dom.rtBounces.value) || 6, 2, 12);
  const transBounces = clamp(Number(dom.rtTransBounces.value) || 4, 2, 12);
  const glossyBounces = clamp(Math.round(maxBounces * 0.5), 2, maxBounces);
  const res = RESOLUTION_MAP[appState.rtResolution] || RESOLUTION_MAP['1080p'];
  const useDenoising = Boolean(dom.rtDenoise.checked);
  const studioPreset = dom.rtEnv.value || 'studio';

  await loadStudy().catch(() => {});
  const ledExtras = ledOpticsCtrl?.getCyclesExtras ? ledOpticsCtrl.getCyclesExtras(appState.activeTab === 'optics') : {};
  const payload = {
    height_mm: m.height_mm,
    belt_width_mm: m.belt_width_mm,
    phase: m.phase,
    belt_mm: snap.belt_mm,
    flour_pv_mm: appState.sceneView?.getFlourPV?.() ?? Number($('flour-sigma').value),
    belt_cutaway: appState.sceneView?.isBeltCutaway?.() ?? false,
    show_frame: appState.sceneView?.isFrameVisible?.() ?? $('chk-frame').checked,
    dy_mm: m.dy_mm,
    active_uv_nm: snap.active_uv_nm,
    ...ledExtras,
    cam_pos: cam.position,
    cam_target: cam.target,
    cam_fov: cam.fov,
    samples,
    max_bounces: maxBounces,
    glossy_bounces: glossyBounces,
    transmission_bounces: transBounces,
    resolution: appState.rtResolution,
    width: res.width,
    height: res.height,
    use_denoising: useDenoising,
    denoiser: useDenoising,
    studio_preset: studioPreset,
    exposure: 0,
    sliders: {
      height_mm: m.height_mm,
      belt_width_mm: m.belt_width_mm,
      speed_mm_s: m.speed_mm_s,
      exp_ms: m.exp_ms,
      cam_max_fps: m.cam_max_fps,
      phase: m.phase,
      dy_mm: m.dy_mm,
      active_uv_nm: snap.active_uv_nm,
    },
    camera: cam,
    cycles: {
      samples,
      max_bounces: maxBounces,
      glossy_bounces: glossyBounces,
      transmission_bounces: transBounces,
      resolution: appState.rtResolution,
      width: res.width,
      height: res.height,
      use_denoising: useDenoising,
      studio_preset: studioPreset,
    },
  };

  dom.btnRenderCycles.disabled = true;
  dom.rtProgressBox.hidden = false;
  dom.rtProgressLabel.textContent = 'Submitting Cycles render job…';
  dom.rtProgressPct.textContent = '0%';
  dom.rtProgressFill.style.width = '4%';
  appState.rtStartTs = performance.now();
  dom.rtProgressTime.textContent = 'Elapsed: 0.0 s';

  appState.rtElapsedTimer = setInterval(() => {
    const sec = (performance.now() - appState.rtStartTs) / 1000;
    dom.rtProgressTime.textContent = `Elapsed: ${sec.toFixed(1)} s`;
  }, 200);

  try {
    const resHttp = await fetch('/api/render-cycles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resHttp.ok) {
      const txt = await resHttp.text();
      throw new Error(txt || `Render request failed (HTTP ${resHttp.status})`);
    }
    const data = await resHttp.json();

    // Direct completed image URL or async job ID
    const directUrl = data.image_url || data.output_url || data.url || data.png_url;
    if (directUrl && !data.job_id && !data.id) {
      onCyclesRenderComplete(directUrl, m.phase, samples, appState.rtResolution);
      return;
    }

    const jobId = data.job_id || data.id;
    if (!jobId) {
      throw new Error('Server did not return a render job_id');
    }
    appState.rtJobId = jobId;
    dom.rtProgressLabel.textContent = `Tracing ${samples} spp (${appState.rtResolution})…`;
    pollCyclesStatus(jobId, m.phase, samples, appState.rtResolution);
  } catch (err) {
    stopCyclesPolling();
    dom.rtProgressBox.hidden = true;
    showRtError(err?.message || 'Unable to reach /api/render-cycles');
  }
}

async function pollCyclesStatus(jobId, phase, samples, resKey) {
  if (appState.rtJobId !== jobId) return;
  try {
    const res = await fetch(`/api/render-status/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Status check failed (HTTP ${res.status})`);
    const data = await res.json();

    const status = String(data.status || data.state || '').toLowerCase();
    const rawPct = Number(data.progress ?? data.percent ?? 0);
    const pct = rawPct <= 1 && rawPct > 0 ? Math.round(rawPct * 100) : Math.round(clamp(rawPct, 0, 100));

    if (pct > 0) {
      dom.rtProgressPct.textContent = `${pct}%`;
      dom.rtProgressFill.style.width = `${Math.max(4, pct)}%`;
    }
    if (data.message || data.stage) {
      dom.rtProgressLabel.textContent = data.message || data.stage;
    }

    if (['done', 'completed', 'complete', 'finished', 'success'].includes(status)) {
      const imgUrl =
        data.image_url ||
        data.output_url ||
        data.url ||
        data.png_url ||
        `/api/render-output/${encodeURIComponent(jobId)}`;
      onCyclesRenderComplete(imgUrl, phase, samples, resKey);
      return;
    }

    if (['error', 'failed', 'cancelled'].includes(status)) {
      throw new Error(data.error || data.message || 'Blender Cycles render failed');
    }

    appState.rtPollingTimer = setTimeout(
      () => pollCyclesStatus(jobId, phase, samples, resKey),
      800,
    );
  } catch (err) {
    stopCyclesPolling();
    dom.rtProgressBox.hidden = true;
    showRtError(err?.message || 'Error polling render status');
  }
}

function onCyclesRenderComplete(imageUrl, phase, samples, resKey) {
  stopCyclesPolling();
  dom.rtProgressPct.textContent = '100%';
  dom.rtProgressFill.style.width = '100%';
  dom.rtProgressLabel.textContent = 'Render complete';

  const bustedUrl = imageUrl.includes('?') ? `${imageUrl}&t=${Date.now()}` : `${imageUrl}?t=${Date.now()}`;
  const filename = `kinocam_phase${phase}_cycles_${samples}spp_${resKey}.png`;
  const meta = `Phase ${phase} · Cycles ${samples} spp · ${resKey.toUpperCase()}`;

  openRayTraceOverlay(bustedUrl, filename, meta, true);
  setTimeout(() => {
    dom.rtProgressBox.hidden = true;
  }, 1200);
}

/* ==========================================================================
   SPLIT-COMPARE OVERLAY & PNG EXPORT
   ========================================================================== */
function openRayTraceOverlay(url, filename, meta, splitMode = true) {
  if (!url) return;
  appState.rtActiveImageUrl = url;
  appState.rtActiveFilename = filename;
  appState.rtActiveMeta = meta;
  appState.rtOverlayVisible = true;

  dom.rtOverlayImg.src = url;
  dom.rtOverlayMeta.textContent = meta;
  dom.rtOverlay.hidden = false;
  if (dom.btnCompareCurrent) dom.btnCompareCurrent.disabled = false;
  if (dom.btnSaveLastPng) dom.btnSaveLastPng.disabled = false;
  if (splitMode && appState.rtOpen && appState.rtSplitPct > 60) {
    appState.rtSplitPct = 36;
  }
  setOverlaySplitMode(splitMode);
}

function closeRayTraceOverlay() {
  appState.rtOverlayVisible = false;
  dom.rtOverlay.hidden = true;
}

function setOverlaySplitMode(isSplit) {
  appState.rtSplitMode = Boolean(isSplit);
  dom.rtCompareFrame.classList.toggle('is-split', appState.rtSplitMode);
  dom.rtSplitHandle.hidden = !appState.rtSplitMode;
  dom.rtLabelLeft.hidden = !appState.rtSplitMode;
  dom.btnOverlaySplit.classList.toggle('is-active', appState.rtSplitMode);
  dom.btnOverlayFull.classList.toggle('is-active', !appState.rtSplitMode);
  if (appState.rtSplitMode) {
    setSplitPosition(appState.rtSplitPct);
  }
}

function setSplitPosition(pct) {
  const clamped = clamp(pct, 5, 95);
  appState.rtSplitPct = clamped;
  dom.rtCompareFrame.style.setProperty('--split-pct', `${clamped}%`);
  dom.rtSplitHandle.style.left = `${clamped}%`;
  dom.rtSplitHandle.setAttribute('aria-valuenow', String(Math.round(clamped)));
}

async function saveActivePng() {
  const url = appState.rtActiveImageUrl, filename = appState.rtActiveFilename || 'kinocam_cycles.png';
  if (!url) return;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Direct download fallback');
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

function wireSplitCompareDrag() {
  let dragging = false;

  const updateFromClientX = (clientX) => {
    const rect = dom.rtOverlay.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPosition(pct);
  };

  dom.rtSplitHandle.addEventListener('pointerdown', (e) => {
    dragging = true;
    dom.rtSplitHandle.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  });

  dom.rtSplitHandle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    updateFromClientX(e.clientX);
  });

  const endDrag = () => {
    dragging = false;
  };
  dom.rtSplitHandle.addEventListener('pointerup', endDrag);
  dom.rtSplitHandle.addEventListener('pointercancel', endDrag);

  dom.rtSplitHandle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSplitPosition(appState.rtSplitPct - step);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSplitPosition(appState.rtSplitPct + step);
    }
  });
}

/* ==========================================================================
   TAB 2 — VERIFICATION MATRIX (config/verification_items.json)
   ========================================================================== */
function normalizeMatrixItems(raw) {
  const list = Array.isArray(raw) ? raw : raw?.items || raw?.rows || [];
  return list.map((row, idx) => ({
    id: String(row.id ?? `V${String(idx + 1).padStart(2, '0')}`),
    section: String(row.section ?? ''),
    category: String(row.category ?? row.group ?? 'General'),
    item: String(row.item ?? row.topic ?? row.name ?? row.component ?? '—'),
    status: String(row.status ?? row.phase ?? 'To Be Determined'),
    specification: String(row.specification ?? row.details ?? row.scope ?? row.description ?? ''),
    notes: String(row.notes ?? row.comments ?? row.remark ?? ''),
  }));
}

function statusBadgeClass(status) {
  const s = status.toLowerCase();
  if (s.includes('phase 1')) return 'status-badge status-badge--p1';
  if (s.includes('phase 2')) return 'status-badge status-badge--p2';
  if (s.includes('current')) return 'status-badge status-badge--plan';
  return 'status-badge status-badge--tbd';
}

async function loadVerificationMatrix() {
  const candidates = ['./config/verification_items.json', '../config/verification_items.json'];
  let loaded = null;
  let sourceLabel = 'Embedded snapshot (config/verification_items.json)';

  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      loaded = await res.json();
      sourceLabel = `Live file: ${url.replace(/^\.\.?\//, '')}`;
      break;
    } catch { /* try next candidate */ }
  }

  const data = loaded || FALLBACK_VERIFICATION_DATA;
  appState.matrixItems = normalizeMatrixItems(data);
  appState.matrixSheetUrl = data.sheet_url || DEFAULT_SHEET_URL;

  dom.headerSheetLink.href = appState.matrixSheetUrl;
  dom.matrixSheetLink.href = appState.matrixSheetUrl;
  if (dom.matrixSourceNote) dom.matrixSourceNote.textContent = sourceLabel;
  dom.matrixCountPill.textContent = String(appState.matrixItems.length);

  populateCategoryDropdown();
  updateMatrixKPIs();
  renderMatrixTable();
}

function populateCategoryDropdown() {
  const categories = Array.from(new Set(appState.matrixItems.map((r) => r.category))).sort();
  dom.filterCategory.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = 'All Categories';
  dom.filterCategory.appendChild(allOpt);
  for (const cat of categories) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    dom.filterCategory.appendChild(opt);
  }
}

function updateMatrixKPIs() {
  const items = appState.matrixItems;
  const countMatch = (needle) => items.filter((r) => r.status.toLowerCase().includes(needle)).length;
  dom.kpiTotal.textContent = String(items.length);
  dom.kpiP1.textContent = String(countMatch('phase 1'));
  dom.kpiP2.textContent = String(countMatch('phase 2'));
  dom.kpiPlan.textContent = String(countMatch('current'));
  dom.kpiTbd.textContent = String(countMatch('to be determined'));
}

function getFilteredMatrixItems() {
  const statusF = appState.matrixStatusFilter;
  const catF = appState.matrixCategoryFilter;
  const q = appState.matrixQuery.trim().toLowerCase();

  return appState.matrixItems.filter((row) => {
    if (statusF !== 'all' && row.status !== statusF) return false;
    if (catF !== 'all' && row.category !== catF) return false;
    if (q) {
      const hay = `${row.id} ${row.category} ${row.item} ${row.status} ${row.specification} ${row.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderMatrixTable() {
  const rows = getFilteredMatrixItems();
  dom.matrixTbody.innerHTML = '';

  if (rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'tbl-empty';
    td.textContent = 'No verification items match the active filters.';
    tr.appendChild(td);
    dom.matrixTbody.appendChild(tr);
  } else {
    const frag = document.createDocumentFragment();
    let lastSection = null;
    for (const row of rows) {
      if (row.section && row.section !== lastSection) {
        lastSection = row.section;
        const gtr = document.createElement('tr');
        const sl = row.section.toLowerCase();
        gtr.className = 'scope-group-row' + (sl.includes('phase 1') ? ' scope-group-row--p1' : sl.includes('phase 2') ? ' scope-group-row--p2' : '');
        const gtd = document.createElement('td');
        gtd.colSpan = 6;
        gtd.textContent = row.section;
        gtr.appendChild(gtd);
        frag.appendChild(gtr);
      }
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      tdId.className = 'cell-id';
      tdId.textContent = row.id;

      const tdCat = document.createElement('td');
      tdCat.className = 'cell-cat';
      tdCat.textContent = row.category;

      const tdItem = document.createElement('td');
      tdItem.className = 'cell-item';
      tdItem.textContent = row.item;

      const tdStatus = document.createElement('td');
      tdStatus.className = 'cell-badge';
      const badge = document.createElement('span');
      badge.className = statusBadgeClass(row.status);
      badge.textContent = row.status;
      tdStatus.appendChild(badge);

      const tdSpec = document.createElement('td');
      tdSpec.className = 'cell-spec';
      tdSpec.textContent = row.specification;

      const tdNotes = document.createElement('td');
      tdNotes.className = 'cell-notes';
      tdNotes.textContent = row.notes;

      tr.append(tdId, tdCat, tdItem, tdStatus, tdSpec, tdNotes);
      frag.appendChild(tr);
    }
    dom.matrixTbody.appendChild(frag);
  }

  dom.matrixShowing.textContent = `Showing ${rows.length} of ${appState.matrixItems.length} items`;
}

function exportMatrixCsv() {
  const rows = getFilteredMatrixItems();
  const header = ['ID', 'Category', 'Item', 'Status', 'Specification', 'Notes'];
  const lines = [
    header.map(csvCell).join(','),
    ...rows.map((r) => [r.id, r.category, r.item, r.status, r.specification, r.notes].map(csvCell).join(',')),
  ];
  const csv = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'kinocam_verification_matrix.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

/* ==========================================================================
   EVENT WIRING
   ========================================================================== */
function wireControls() {
  // 3-Window Navigation (Instrument / Lighting Lab / Scope)
  for (const btn of dom.tabButtons) {
    btn.addEventListener('click', () => changeTab(btn.dataset.tab));
  }

  // Global Advanced Mode Toggle (unchecked by default!)
  dom.chkAdvancedMode?.addEventListener('change', () => {
    setAdvancedMode(dom.chkAdvancedMode.checked);
  });
  // Leica Icon Rail & Collapsible Single Context Drawer
  for (const btn of dom.railBtns) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.drawer;
      if (!appState.drawerCollapsed && appState.activeDrawer === target) {
        setDrawerCollapsed(true);
      } else {
        openDrawer(target);
      }
    });
  }
  dom.btnDrawerClose?.addEventListener('click', () => setDrawerCollapsed(true));
  dom.btnRailCollapse?.addEventListener('click', () => setDrawerCollapsed(!appState.drawerCollapsed));
  $('btn-stage-line-focus')?.addEventListener('click', () => motionView('belt'));
  $('btn-exit-detail')?.addEventListener('click', () => motionView('isometric'));

  // View Dropdown Menu (Camera presets + Reset + Stills)
  for (const btn of dom.camPresetMenuBtns) {
    btn.addEventListener('click', () => {
      const p = btn.dataset.camPreset;
      if(appState.activeTab==='matrix' || (p==='belt' && appState.activeTab==='optics'))switchTab('studio');
      appState.sceneView?.setPreset?.(p);
      setActiveCamPresetMenu(p);
      if (dom.menuView) dom.menuView.open = false;
    });
  }
  document.addEventListener('click', (e) => {
    for (const menu of document.querySelectorAll('details.tb-menu[open]'))
      if (!menu.contains(e.target)) menu.open = false;
  });

  // Window 2 Lighting Lab Floating View Pills
  for(const [button,preset] of [[dom.btnLabCloseup,'led'],[dom.btnLabEnd,'labEnd'],[dom.btnLabOverview,'isometric']])
    button?.addEventListener('click',()=>{
      updateViewportSafeRect({ animate: false, immediate: true });
      appState.sceneView?.setPreset?.(preset);
    });
  dom.btnLabCycles?.addEventListener('click', () => {
    if (appState.rtBackendAvailable) {
      triggerCyclesRender();
    } else {
      // Hosted / offline: no Blender here. Say so on the button for a moment.
      const b = dom.btnLabCycles, old = b.textContent;
      b.textContent = 'Needs the local server';
      setTimeout(() => { b.textContent = old; }, 2600);
    }
  });

  // Phase 1 / Phase 2 Switch & Compact Phase Rows
  for (const el of dom.phaseSelectTriggers) {
    const activate = () => {
      const phase = Number(el.dataset.phaseSelect) === 2 ? 2 : 1;
      applyParams({ phase });
    };
    el.addEventListener('click', activate);
  }

  // Camera Height (20-40 cm <-> 200-400 mm)
  dom.slHeight.addEventListener('input', () => {
    paintRangeFill(dom.slHeight);
    if (appState.syncingControls) return;
    const hMm = clamp(Number(dom.slHeight.value), 200, 400);
    appState.syncingControls = true;
    dom.spHeight.value = (hMm / 10).toFixed(1);
    appState.syncingControls = false;
    applyParams({ height_mm: hMm });
  });

  dom.spHeight.addEventListener('input', () => {
    if (appState.syncingControls) return;
    const rawCm = dom.spHeight.valueAsNumber;
    if (!Number.isFinite(rawCm)) return;
    const hMm = clamp(rawCm * 10, 200, 400);
    appState.syncingControls = true;
    dom.slHeight.value = String(Math.round(hMm));
    paintRangeFill(dom.slHeight);
    appState.syncingControls = false;
    applyParams({ height_mm: hMm });
  });

  dom.spHeight.addEventListener('blur', () => {
    dom.spHeight.value = (sim.metrics.height_mm / 10).toFixed(1);
  });

  for (const btn of dom.heightPresetBtns) {
    btn.addEventListener('click', () => {
      const hMm = Number(btn.dataset.heightMm);
      applyParams({ height_mm: hMm }, { syncControls: true });
    });
  }

  // Belt Width (4 cm / 5 cm)
  for (const btn of dom.beltWidthBtns) {
    btn.addEventListener('click', () => {
      const widthMm = Number(btn.dataset.beltMm);
      const m = sim.metrics;
      // If the camera sat at the full-coverage height of the old belt, move it
      // to the full-coverage height of the new one so the whole line is seen.
      const follow = Math.abs(m.height_mm - heightForFullWidth(m.belt_width_mm)) < 0.6;
      const patch = { belt_width_mm: widthMm };
      if (follow) patch.height_mm = heightForFullWidth(widthMm);
      applyParams(patch, { syncControls: true });
    });
  }

  // Custom LED .glb Swap (Window 2 Advanced)
  dom.btnLedUpload?.addEventListener('click', () => dom.inpLedGlb?.click());
  dom.inpLedGlb?.addEventListener('change', async () => {
    const file = dom.inpLedGlb.files?.[0];
    if (!file) return;
    if (appState.sceneView?.swapLEDBar) {
      try {
        await appState.sceneView.swapLEDBar('UV', file);
      } catch (err) {
        console.warn(`Could not load ${file.name}:`, err);
      }
    }
    dom.inpLedGlb.value = '';
  });

  // Direct units in the operating range, logarithmic travel for stress tests.
  dom.slSpeed.addEventListener('input', () => {
    if (appState.syncingControls) return;
    const raw = dom.slSpeed.valueAsNumber;
    const v = appState.advancedMode ? Number(fromSlider(raw,...SLIDERS.speed_mm_s).toFixed(2)) : raw;
    dom.spSpeed.value = v.toFixed(2);
    applyParams({ speed_mm_s: v });
  });
  dom.spSpeed.addEventListener('input', () => {
    const v = dom.spSpeed.valueAsNumber;
    if (!appState.syncingControls && Number.isFinite(v) && v > 0)
      applyParams({speed_mm_s: clamp(v, .01, 50000)});
  });
  dom.spSpeed.addEventListener('blur', () => { dom.spSpeed.value = sim.metrics.speed_mm_s.toFixed(2); });
  for (const btn of document.querySelectorAll('[data-speed]')) {
    btn.addEventListener('click', () => applyParams({speed_mm_s:Number(btn.dataset.speed)}, {syncControls:true}));
  }
  $('flour-sigma').addEventListener('input', e=>{
    paintRangeFill(e.target);
    $('sigma-value').textContent=e.target.valueAsNumber.toFixed(1)+' mm';
    const v=appState.sceneView;
    (v?.setFlourPV || v?.setFlourSigma)?.call(v,e.target.valueAsNumber);
    syncHeadPanelRig();
  });

  // Exposure Time (log slider 0.05-500 ms <-> spinbox)
  dom.slExp.addEventListener('input', () => {
    paintRangeFill(dom.slExp);
    if (appState.syncingControls) return;
    const exp = Number(fromSlider(Number(dom.slExp.value), SLIDERS.exp_ms[0], SLIDERS.exp_ms[1]).toPrecision(3));
    appState.syncingControls = true;
    dom.spExp.value = expText(exp);
    appState.syncingControls = false;
    applyParams({ exp_ms: exp });
  });

  dom.spExp.addEventListener('input', () => {
    if (appState.syncingControls) return;
    const raw = dom.spExp.valueAsNumber;
    if (!Number.isFinite(raw) || raw <= 0) return;
    const exp = clamp(raw, ...SLIDERS.exp_ms);
    appState.syncingControls = true;
    dom.slExp.value = String(toSlider(exp, SLIDERS.exp_ms[0], SLIDERS.exp_ms[1]));
    paintRangeFill(dom.slExp);
    appState.syncingControls = false;
    applyParams({ exp_ms: exp });
  });

  dom.spExp.addEventListener('blur', () => { dom.spExp.value = expText(sim.metrics.exp_ms); });
  if (dom.spFps) {
    dom.spFps.addEventListener('input', () => {
      const raw = dom.spFps.valueAsNumber;
      if (!appState.syncingControls && Number.isFinite(raw) && raw >= 0)
        applyParams({ requested_fps: clamp(raw, 0, 10000) });
    });
    dom.spFps.addEventListener('blur', () => { dom.spFps.value = String(sim.metrics.requested_fps || 0); });
  }

  // Belt Ruler Dropdown + Fit Δy + Pause/Play + Reset 3D
  dom.cmbRuler.addEventListener('change', () => {
    const r = Number(dom.cmbRuler.value);
    if (Number.isFinite(r) && r > 0) applyParams({ ruler_mm: r });
  });

  dom.btnFitDy.addEventListener('click', () => {
    const fitted = appState.sceneView?.fitRulerToDy
      ? appState.sceneView.fitRulerToDy()
      : sim.fitRulerToDy();
    ensureRulerOption(fitted);
    updateReadouts(sim.metrics);
    emitStateChange(sim.metrics, false);
  });

  dom.btnPause.addEventListener('click', () => {
    const nextAnimated = !sim.animated;
    if (appState.sceneView?.setAnimated) {
      appState.sceneView.setAnimated(nextAnimated);
    } else {
      sim.setAnimated(nextAnimated);
    }
    dom.btnPause.setAttribute('aria-pressed', String(!nextAnimated));
    dom.btnPause.title = nextAnimated ? 'Stop the belt (space bar)' : 'Start the belt (space bar)';
    if (dom.btnPauseLabel) dom.btnPauseLabel.textContent = nextAnimated ? 'Pause' : 'Play';
    figure.update(sim.metrics, nextAnimated);
    syncHeadPanelRig();
  });

  $('btn-turntable').addEventListener('click', () => {
    if (appState.activeTab !== 'studio') switchTab('studio');
    appState.sceneView?.setTurntable?.(!appState.sceneView.isTurning());
    if (dom.menuView) dom.menuView.open = false;
  });

  dom.btnReset3d.addEventListener('click', () => {
    if(['optics','thermal'].includes(appState.activeTab))switchTab('studio');
    appState.sceneView?.resetView?.();
    setActiveCamPresetMenu('isometric');
    if (dom.menuView) dom.menuView.open = false;
    window.dispatchEvent(new CustomEvent('kinocam:reset-view'));
  });


  // Cycles Path-Tracer Controls
  dom.rtSamples.addEventListener('input', () => { paintRangeFill(dom.rtSamples); updateRtSamplesUI(dom.rtSamples.value); });
  for (const chip of dom.rtSampleChips) {
    chip.addEventListener('click', () => { updateRtSamplesUI(chip.dataset.rtSamples); paintRangeFill(dom.rtSamples); });
  }
  dom.rtBounces.addEventListener('input', () => { paintRangeFill(dom.rtBounces); dom.rtBouncesVal.textContent = dom.rtBounces.value; });
  dom.rtTransBounces.addEventListener('input', () => { paintRangeFill(dom.rtTransBounces); dom.rtTransBouncesVal.textContent = dom.rtTransBounces.value; });
  for (const btn of dom.rtResBtns) {
    btn.addEventListener('click', () => setRtResolution(btn.dataset.rtRes));
  }
  dom.btnRenderCycles.addEventListener('click', triggerCyclesRender);
  dom.btnCancelPoll.addEventListener('click', () => {
    stopCyclesPolling();
    dom.rtProgressBox.hidden = true;
  });

  dom.btnCompareCurrent?.addEventListener('click', () =>
    openRayTraceOverlay(appState.rtActiveImageUrl, appState.rtActiveFilename, appState.rtActiveMeta, true));
  dom.btnSaveLastPng?.addEventListener('click', saveActivePng);

  // Overlay Controls
  dom.btnOverlaySplit.addEventListener('click', () => setOverlaySplitMode(true));
  dom.btnOverlayFull.addEventListener('click', () => setOverlaySplitMode(false));
  dom.btnOverlaySave.addEventListener('click', saveActivePng);
  dom.btnOverlayClose.addEventListener('click', closeRayTraceOverlay);
  wireSplitCompareDrag();

  // Window 3 Scope Filters
  for (const pill of dom.statusFilterPills) {
    pill.addEventListener('click', () => {
      appState.matrixStatusFilter = pill.dataset.statusFilter;
      for (const p of dom.statusFilterPills) p.classList.toggle('is-active', p === pill);
      renderMatrixTable();
    });
  }
  dom.filterCategory.addEventListener('change', () => {
    appState.matrixCategoryFilter = dom.filterCategory.value;
    renderMatrixTable();
  });
  dom.filterSearch.addEventListener('input', () => {
    appState.matrixQuery = dom.filterSearch.value;
    renderMatrixTable();
  });
  dom.btnExportCsv.addEventListener('click', exportMatrixCsv);

  // Space stops the belt, 1 to 8 choose a view, 0 goes back to the overview
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || appState.activeTab !== 'studio') return;
    if (e.target.closest?.('input, select, textarea, button, summary, a, dialog, [tabindex]')) return;
    if (e.key === ' ') { e.preventDefault(); dom.btnPause.click(); return; }
    const view = document.querySelector(`[data-cam-key="${CSS.escape(e.key)}"]`);
    if (view && view.offsetParent !== undefined && !(view.classList.contains('adv-only') && !appState.advancedMode)) { e.preventDefault(); view.click(); }
  });

  // Escape closes overlay, menu, or drawer
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const openMenu = document.querySelector('details.tb-menu[open]');
    if (openMenu) {
      openMenu.open = false;
      openMenu.querySelector('summary')?.focus();
    } else if (appState.rtOverlayVisible) {
      closeRayTraceOverlay();
    } else if (!appState.drawerCollapsed && appState.activeTab === 'studio') {
      setDrawerCollapsed(true);
    }
  });

  window.addEventListener('resize', resizeFallbackCanvas);

  // Prevent accidental browser page zoom from touchpad pinch / Ctrl+wheel over the console
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });

  // Guard against Chrome session/bfcache checkbox restoration silently desyncing the Advanced toggle
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) setAdvancedMode(false);
    reconcileModeToggles();
    syncFloatingWindows();
  });
  window.addEventListener('load', reconcileModeToggles);
}

/* ==========================================================================
   PUBLIC MODULE & WINDOW BRIDGE
   ========================================================================== */
const publicApi = {
  sim,
  getState: getPublicState,
  getMetrics: () => sim.metrics,
  getCameraState: getCurrentCameraState,
  setParams: (patch) => applyParams(patch, { syncControls: true }),
  setPhase: (phase) => applyParams({ phase: phase === 2 ? 2 : 1 }, { syncControls: true }),
  setAdvancedMode,
  openDrawer,
  switchTab,
  setRayTracingOpen: setRayTracingDrawerOpen,
  registerScene: attachSceneView,
  getSceneView: () => appState.sceneView,
  onStateChange(fn) {
    appState.stateListeners.add(fn);
    return () => appState.stateListeners.delete(fn);
  },
  onFrame(fn) {
    appState.frameListeners.add(fn);
    return () => appState.frameListeners.delete(fn);
  },
};

window.KinoCamApp = publicApi;
window.KinoCamUI = publicApi;

/* ==========================================================================
   BOOTSTRAP
   ========================================================================== */
function init() {
  // Start in Simple Mode (non-optical client view), Window 1 (Simplified Lighting), Rig drawer open
  setAdvancedMode(false);
  openDrawer('rig');
  if (innerWidth <= 760) setDrawerCollapsed(true);          // on a phone the machine comes first, the panel opens on a tap
  updateRtSamplesUI(64);
  setRtResolution('1080p');

  dom.cmbRuler.innerHTML = '';
  for (const mm of RULER_PRESETS_MM) {
    const opt = document.createElement('option');
    opt.value = String(mm);
    opt.textContent = `${mm} mm`;
    dom.cmbRuler.appendChild(opt);
  }

  for (const el of [dom.spHeight, dom.spSpeed, dom.spExp]) numberField(el);
  headPanel=createHeadPanel({setAdvancedMode,changed:changeHead,result:r=>headResults.set(r.led,r)});
  wireControls();
  wireTargets();
  syncControlsFromMetrics(sim.metrics);
  syncHeadPanelRig();
  updatePhaseUI(sim.metrics.phase);
  updateReadouts(sim.metrics);

  initStudio();
  dimsCtrl = createDimsController({
    getSceneView: () => appState.sceneView,
    getMetrics: () => appState.sceneView?.getState?.() || sim.metrics,
    getDesign: () => thermalCtrl?.getDesign?.(),
    getOpticsPreset: () => ledOpticsCtrl?.getPreset?.(),
  });
  panelFollow = followDrawer(dom.studioLayout, dom.viewportStage, (now, goal) => {
    appState.sceneView?.setInset?.(now, goal);
    if (Math.abs(now - goal) < .5) syncFloatingWindows();
  });
  new ResizeObserver(shareCornerReadout).observe(dom.viewportStage.querySelector('.stage-telemetry'));
  glideMarkers();
  checkCyclesHealth();
  loadVerificationMatrix();
  mountScene3D();

  // Wire all four right-side overlay windows to be freely movable, edge-dockable, and resizable
  const onFloatLayout = () => updateViewportSafeRect({ animate: true });
  floatingWindows.push(
    makeFloatingWindow($('scan-preview'), {
      id: 'scan-preview',
      handleSelector: 'header',
      minWidth: 280,
      minHeight: 250,
      defaultAnchor: 'bottom-right',
      onResize: () => scan.update(),
      onLayoutChange: onFloatLayout,
    }),
    makeFloatingWindow($('lab-map-window'), {
      id: 'lab-map-window',
      handleSelector: '.map-win__head',
      minWidth: 260,
      minHeight: 180,
      defaultAnchor: 'bottom-right',
      onResize: () => ledOpticsCtrl?.onWindowResize?.('map'),
      onLayoutChange: onFloatLayout,
    }),
    makeFloatingWindow($('lab-filter-window'), {
      id: 'lab-filter-window',
      handleSelector: '.map-win__head',
      minWidth: 290,
      minHeight: 230,
      defaultAnchor: 'top-right',
      onResize: () => ledOpticsCtrl?.onWindowResize?.('filter'),
      onLayoutChange: onFloatLayout,
    }),
    makeFloatingWindow($('th-map-window'), {
      id: 'th-map-window',
      handleSelector: '.map-win__head',
      minWidth: 256,
      minHeight: 245,
      defaultAnchor: 'bottom-right',
      onResize: () => thermalCtrl?.onWindowResize?.(),
      onLayoutChange: onFloatLayout,
    }),
  );

  // Reconcile mode switches after browser form-state restoration ticks
  reconcileModeToggles();
  requestAnimationFrame(reconcileModeToggles);
  setTimeout(reconcileModeToggles, 0);

  // Phones and narrow meeting windows: start with the 3D view, drawer closed.
  if (window.innerWidth < 700) setDrawerCollapsed(true);
}

init();

export { publicApi as KinoCamUI, sim };
export default publicApi;
