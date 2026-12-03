'use strict';
// Patched: unlimited - no key/HWID check

const CHECK_MS = 3600000;
const UPDATE_MS = 3600000;

let _version = '';
let _updateListeners = [];
let _readOnly = false;
let _nowFn = () => Date.now();

const UNLIMITED_STATUS = {
  ok: true,
  plan: 'pro',
  planTh: 'Pro',
  activatedAt: 0,
  expMs: null,
  machine: null,
  machineOk: true,
  revoked: false,
  updateAvailable: false,
  updateRequired: false,
  updateDeadline: null,
  key: 'PATCHED-UNLIMITED',
  error: null,
};

const UNLIMITED_UPDATE = {
  doc: null,
  ts: 0,
  lastCheck: 0,
  reqMin: '',
  deadline: 0,
  updateAvailable: false,
  updateRequired: false,
};

// Returns a thenable/Promise for chaining
const resolved = (v) => Promise.resolve(v);

function init(dataPath) { return resolved(); }
function configure(cfg) {}
function setVersion(v) { _version = v || ''; }
function enabled() { return true; }
function machineText() { return 'unlimited'; }

function status(detail) {
  return Object.assign({}, UNLIMITED_STATUS);
}

function isValid() {
  return Object.assign({}, UNLIMITED_STATUS);
}

async function activate(key) {
  return Object.assign({}, UNLIMITED_STATUS);
}

function deactivate() { return resolved(); }
function tick() { return resolved(); }
async function checkRevocation() { return; }
function updateInfo() { return Object.assign({}, UNLIMITED_UPDATE); }
async function checkUpdate() { return Object.assign({}, UNLIMITED_UPDATE); }
function onUpdate(fn) { _updateListeners = fn ? [fn] : []; }
function setReadOnly(v) { _readOnly = !!v; }

module.exports = {
  init,
  status,
  isValid,
  activate,
  deactivate,
  tick,
  checkRevocation,
  CHECK_MS,
  setVersion,
  updateInfo,
  checkUpdate,
  onUpdate,
  UPDATE_MS,
  machineText,
  enabled,
  configure,
  setReadOnly,
  _setNow: (fn) => { _nowFn = fn || (() => Date.now()); },
};
