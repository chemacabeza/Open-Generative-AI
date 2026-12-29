/* eslint-disable @typescript-eslint/no-require-imports -- also loaded by plain Node.js in its tests */
'use strict';
// Trusted Studio backend only. Never expose this module or a generic spawn API to a renderer.
const {spawn} = require('node:child_process');
const path = require('node:path');
const {createInterface} = require('node:readline');

const SDXL = Object.freeze({
  repository: 'stabilityai/stable-diffusion-xl-base-1.0',
  file: 'sd_xl_base_1.0.safetensors',
  bytes: 6938078334,
  sha256: '31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b'
});
const suggestedFolder = process.platform === 'darwin'
  ? path.join(require('node:os').homedir(), 'Azulejo-Studio', 'Models') : '/media/Shared/Azulejo-Studio/Models';
const PART = '.' + SDXL.file + '.' + SDXL.sha256.slice(0,12) + '.part';
const active = new Set();

function supports(item) {
  return !!item && item.repository === SDXL.repository && item.file === SDXL.file
    && item.bytes === SDXL.bytes && typeof item.sha256 === 'string'
    && item.sha256.toLowerCase() === SDXL.sha256
    && typeof item.revision === 'string' && /^(?:main|[a-f0-9]{40})$/.test(item.revision);
}

function error(code) {
  return Object.assign(new Error('SDXL: ' + code), {code});
}
function isAbsolute(s) {
  return typeof s === 'string' && path.isAbsolute(s) && s !== '/' &&
    path.normalize(s) === s && !/[\x00-\x1f]/.test(s);
}
function safeFile(name) {
  return typeof name === 'string' && !name.startsWith('.') && path.basename(name) === name &&
    !/[\\\x00-\x1f]/.test(name) && name.toLowerCase().endsWith('.safetensors');
}
function number(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

// Supply process.resourcesPath for a packaged app. In development pass the absolute
// resources directory from the trusted app root. Never read this from UI data.
function createSdxlBridge(resourcesRoot) {
  if (!isAbsolute(resourcesRoot)) throw error('RESOURCE_ROOT');
  const helper = path.join(resourcesRoot, 'azulejo', 'Download-SDXL-Local.py');

  function run(action, job, hooks) {
    if (!supports(job.model)) throw error('UNSUPPORTED_MODEL');
    if (!isAbsolute(job.folder) || (job.source != null && !isAbsolute(job.source))) {
      throw error('INVALID_PATH');
    }
    const {folder, source, model: {revision}} = job;
    const {signal, onProgress, validateCandidate} = hooks;
    if (signal?.aborted) throw error('STOPPED');

    return new Promise((resolve, reject) => {
      const proc = spawn('/usr/bin/python3', ['-I','-B','-u',helper], {
        shell: false, cwd: '/', detached: false, stdio: ['pipe','pipe','ignore'],
        env: {LANG:'C.UTF-8', PATH:'/usr/bin:/bin'}
      });
      const lines = createInterface({input: proc.stdout, crlfDelay: Infinity});
      let failure, terminal, prepared, killTimer, closed = false, validationPending = false;
      function stop(code) {
        if (closed || failure) return;
        failure = error(code);
        if (proc.pid && proc.exitCode === null) {
          proc.kill('SIGTERM');
          killTimer = setTimeout(() => {
            if (!closed && proc.exitCode === null) proc.kill('SIGKILL');
          }, 3000);
          killTimer.unref();
        }
      }
      function abort() { stop('STOPPED'); }
      const send = obj => proc.stdin.write(JSON.stringify(obj) + '\n');
      proc.on('error', () => stop('WORKER_START'));
      proc.stdin.on('error', () => stop('WORKER_INPUT'));
      proc.stdout.on('error', () => stop('WORKER_OUTPUT'));
      lines.on('error', () => stop('WORKER_OUTPUT'));
      signal?.addEventListener('abort', abort, {once:true});
      proc.on('close', (status) => {
        closed = true;
        clearTimeout(killTimer);
        signal?.removeEventListener('abort', abort);
        lines.close();
        if (failure) return reject(failure);
        if (status !== 0 || !terminal) return reject(error('WORKER_EXIT'));
        resolve(terminal);
      });
      lines.on('line', line => {
        if (failure || closed) return;
        try {
          if (terminal || line.length > 16384) return stop('PROTOCOL');
          const msg = JSON.parse(line);
          if (msg.type === 'error') {
            failure = error(typeof msg.code === 'string' && /^[A-Z_]{1,60}$/.test(msg.code)
              ? msg.code : 'PROTOCOL');
            return;
          }
          if (msg.type === 'progress' && !prepared && number(msg.bytes) &&
              msg.bytes <= msg.total && msg.total === SDXL.bytes &&
              ['downloading','checking','copying'].includes(msg.phase)) {
            onProgress?.({phase:msg.phase, bytes:msg.bytes, total:msg.total});
            return;
          }
          if (msg.type === 'review' && action === 'review'
              && [msg.partialBytes, msg.freeBytes, msg.requiredBytes].every(number)
              && (msg.existing === null || safeFile(msg.existing))) {
            terminal = {partialBytes:msg.partialBytes, freeBytes:msg.freeBytes,
              requiredBytes:msg.requiredBytes, existing:msg.existing && path.join(folder, msg.existing)};
            proc.stdin.end();
            return;
          }
          if (msg.type === 'prepared' && action === 'install' && !prepared
              && typeof msg.reused === 'boolean' &&
              (msg.reused ? safeFile(msg.name) : msg.name === PART)) {
            prepared = {name: msg.reused ? msg.name : SDXL.file, reused:msg.reused};
            validationPending = true;
            const candidate = {path:path.join(folder,msg.name), finalPath:path.join(folder,prepared.name),
              reused:prepared.reused, signal};
            Promise.resolve().then(() => validateCandidate(candidate)).then(allowed => {
              if (failure || closed) return;
              if (allowed !== true) return stop('VALIDATION_DECLINED');
              validationPending = false;
              send({action:'publish'});
              proc.stdin.end();
            }).catch(() => stop('VALIDATION_DECLINED'));
            return;
          }
          if (msg.type === 'done' && prepared && !validationPending &&
              msg.name === prepared.name && msg.reused === prepared.reused) {
            terminal = {path:path.join(folder, prepared.name), reused:prepared.reused};
            return;
          }
          stop('PROTOCOL');
        } catch { stop('PROTOCOL'); }
      });
      send({action, folder, source:source ?? null, revision});
    });
  }

  return Object.freeze({
    async review(job, hooks = {}) {
      return run('review', job, hooks);
    },
    async installApproved(job, hooks) {
      // The queue must consume the actual approval and bind it to a reviewed job.
      // This flag is a guard against accidental calls, never an authorization token.
      if (job.approved !== true) throw error('APPROVAL_REQUIRED');
      if (typeof hooks?.validateCandidate !== 'function' ||
          typeof hooks?.register !== 'function') throw error('MISSING_STUDIO_HOOKS');
      if (active.has(SDXL.sha256)) throw error('BUSY');
      active.add(SDXL.sha256);
      try {
        const result = await run('install', job, hooks);
        if (hooks.signal?.aborted) throw error('STOPPED');
        try {
          const modelId = await hooks.register(result);
          if (typeof modelId !== 'string' || !modelId.trim()) throw error('REGISTER_FAILED');
          return {...result, modelId};
        } catch {
          // A retry finds and rechecks the published file, without another download.
          throw error('REGISTER_FAILED');
        }
      } finally {
        active.delete(SDXL.sha256);
      }
    }
  });
}
module.exports = {SDXL, suggestedFolder, supports, createSdxlBridge};
