/* eslint-disable @typescript-eslint/no-require-imports -- plain Node.js */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join, resolve} = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const root = resolve(__dirname, '../..');
const production = require('../../src/lib/server/hub/sdxl-local.cjs');
const file = production.SDXL.file;
const original = join(root,'resources','azulejo','Download-SDXL-Local.py');
const script = fs.readFileSync(original, 'utf8');
const read = p => fs.readFileSync(p, 'utf8');
const header = Buffer.from(JSON.stringify({fixture:{dtype:'F32',shape:[2048],data_offsets:[0,8192]}}));
const prefix = Buffer.alloc(8);
prefix.writeBigUInt64LE(BigInt(header.length));
const small = Buffer.concat([prefix,header,Buffer.alloc(8192,17)]);
const tinyHash = createHash('sha256').update(small).digest('hex');
const write = fs.writeFileSync;
const changed = s => s.replaceAll(String(production.SDXL.bytes),String(small.length))
                        .replaceAll(production.SDXL.sha256,tinyHash);

function fixture(t) {
  const dir = fs.mkdtempSync(join(os.tmpdir(),'Studio worker — '));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const folder = join(dir,'Local Models');
  const resources = join(dir,'resources');
  fs.mkdirSync(folder);
  fs.mkdirSync(join(resources,'azulejo'),{recursive:true});
  write(join(dir,'bytes'),small);
  const mode = s => write(join(dir,'mode'),s);
  mode('ok');
  const code = changed(script).split('if __name__ == "__main__":')[0];
  const worker = join(resources, 'azulejo','Download-SDXL-Local.py');
  write(worker,code + read(join(__dirname,'offline.py')));
  const mod = join(dir,'bridge.cjs');
  write(mod, changed(read(join(root,'src/lib/server/hub/sdxl-local.cjs'))));
  const {createSdxlBridge, SDXL} = require(mod);
  const bridge = createSdxlBridge(resources);
  const job = {folder,model:{...SDXL,revision:'main'},approved:true};
  const seen = [];
  const hooks = {
    onProgress: e => seen.push(e.phase),
    validateCandidate: ({path}) => {
      assert.deepEqual(fs.readFileSync(path), small);
      seen.push('validated');
      return true;
    },
    register: ({path}) => {
      assert.deepEqual(fs.readFileSync(path), small);
      seen.push('registered');
      return 'model-1';
    }
  };
  const submit = (h={},j={}) => bridge.installApproved({...job,...j},{...hooks,...h});
  const final = join(folder,file);
  const calls = () => fs.existsSync(join(dir,'requests')) ? read(join(dir,'requests')).trim().split('\n').map(Number) : [];
  return {bridge,job,hooks,submit,folder,dir,final,seen,calls,mode,worker};
}
const rejected = (p,code) => assert.rejects(p, err => err.code===code);

test('production identity matches only the intended SDXL file',() => {
  const item={...production.SDXL,revision:'main'};
  assert.equal(production.supports(item),true);
  assert.ok(script.includes(item.sha256) && script.includes(String(item.bytes)));
  for (const bad of [{revision:'a/../b'}, {file:'sd_xl_base_1.0_0.9vae.safetensors'},
    {bytes:10},{sha256:'00'},{repository:'unrelated/model'}])
    assert.equal(production.supports({...item,...bad}),false);
});

test('release worker review runs without a terminal or a network call',async t=>{
  const f=fixture(t);
  const bridge=production.createSdxlBridge(join(root,'resources'));
  const r=await bridge.review({folder:f.folder,model:{...production.SDXL,revision:'main'}});
  assert.equal(r.requiredBytes,production.SDXL.bytes+1024**3);
  assert.equal(r.existing,null);
  assert.deepEqual(fs.readdirSync(f.folder),[]);
});

test('only an approved, supported job can run',async t=>{
  const f=fixture(t);
  await rejected(f.submit({},{approved:false}),'APPROVAL_REQUIRED');
  await rejected(f.submit({},{folder:'relative'}),'INVALID_PATH');
  await rejected(f.submit({},{model:{...f.job.model,file:'other.safetensors'}}),'UNSUPPORTED_MODEL');
  await rejected(f.submit({validateCandidate:null}),'MISSING_STUDIO_HOOKS');
  assert.deepEqual(f.calls(),[]);
});

test('review does not start a transfer or write files',async t=>{
  const f=fixture(t);
  const r=await f.bridge.review(f.job);
  assert.equal(r.requiredBytes,small.length+12);
  assert.equal(r.partialBytes,0);
  assert.deepEqual(fs.readdirSync(f.folder),[]);
  assert.deepEqual(f.calls(),[]);
});

test('download, verify, validate, publish, register, reopen',async t=>{
  const f=fixture(t);
  const r=await f.submit({validateCandidate: async c=>{
    assert.equal(fs.existsSync(f.final),false);
    assert.ok(c.path.endsWith('.part'));
    return f.hooks.validateCandidate(c);
  }});
  assert.deepEqual(r,{path:f.final,reused:false,modelId:'model-1'});
  assert.ok(f.seen.includes('downloading') && f.seen.includes('checking'));
  assert.deepEqual(f.seen.slice(-2),['validated','registered']);
  assert.equal((await f.bridge.review(f.job)).existing,f.final);
  assert.equal((await f.submit()).reused,true);
  assert.deepEqual(f.calls(),[0]);
});

test('browser import preserves original and uses no network',async t=>{
  const f=fixture(t);
  const source=join(f.dir,'Browser file (1).safetensors');
  write(source,small);
  await f.submit({},{source});
  assert.deepEqual(fs.readFileSync(source),small);
  assert.ok(f.seen.includes('copying'));
  assert.deepEqual(f.calls(),[]);
});

test('a different browser file cannot trigger an unintended network fallback',async t=>{
  const f=fixture(t);
  const source=join(f.dir,'different.safetensors');
  write(source,Buffer.alloc(small.length));
  await rejected(f.submit({},{source}),'INVALID_SOURCE');
  assert.deepEqual(f.calls(),[]);
});

test('existing verified alias is reused in place',async t=>{
  const f=fixture(t);
  const alias=join(f.folder,'sdXL_v10VAEFix.safetensors');
  write(alias,small);
  const r=await f.submit();
  assert.equal(r.path,alias);
  assert.equal(r.reused,true);
  assert.equal(fs.existsSync(f.final),false);
  assert.deepEqual(f.calls(),[]);
});

test('same-name conflict is never overwritten',async t=>{
  const f=fixture(t);
  write(f.final,'mine');
  await rejected(f.submit(),'DESTINATION_CONFLICT');
  assert.equal(read(f.final),'mine');
  assert.deepEqual(f.calls(),[]);
});

test('an unrelated file appearing during approval is preserved',async t=>{
  const f=fixture(t);
  await rejected(f.submit({validateCandidate:()=>{ write(f.final,'mine');return true; }}),'DESTINATION_CONFLICT');
  assert.equal(read(f.final),'mine');
  assert.ok(!f.seen.includes('registered'));
});

test('a changed staged file cannot pass the validation handshake',async t=>{
  const f=fixture(t);
  await rejected(f.submit({validateCandidate:({path})=>{write(path,'changed');return true;}}),'FILE_CHANGED');
  assert.ok(!fs.existsSync(f.final));
});

test('declining engine validation leaves no installed file',async t=>{
  const f=fixture(t);
  await rejected(f.submit({validateCandidate:()=>false}),'VALIDATION_DECLINED');
  assert.ok(!fs.existsSync(f.final));
  assert.ok(!f.seen.includes('registered'));
  await f.submit();
  assert.deepEqual(f.calls(),[0]);
});

test('retry registration without downloading a second copy',async t=>{
  const f=fixture(t);
  await rejected(f.submit({register:()=>{throw Error('offline');}}),'REGISTER_FAILED');
  assert.equal((await f.submit()).reused,true);
  assert.deepEqual(f.calls(),[0]);
});

test('interruption, app restart and verified range resume',async t=>{
  const f=fixture(t); f.mode('interrupt');
  await rejected(f.submit(),'INTERRUPTED');
  assert.equal((await f.bridge.review(f.job)).partialBytes,256);
  f.mode('ok');
  await f.submit();
  assert.deepEqual(f.calls(),[0,256]);
});

test('ignored Range never appends a duplicate body',async t=>{
  const f=fixture(t); f.mode('interrupt');
  await rejected(f.submit(),'INTERRUPTED');
  f.mode('ignore-range');
  await rejected(f.submit(),'RANGE_MISMATCH');
  assert.equal((await f.bridge.review(f.job)).partialBytes,256);
});

test('cancellation and duplicate-click protection during a transfer',async t=>{
  const f=fixture(t); f.mode('slow');
  const controls = new AbortController();
  const running=f.submit({signal:controls.signal,onProgress:e=>{
    if (e.phase==='downloading' && e.bytes>0) controls.abort();
  }});
  await rejected(f.submit(),'BUSY');
  await rejected(running,'STOPPED');
  assert.ok(!fs.existsSync(f.final));
  assert.deepEqual(f.calls(),[0]);
});

test('rejects LoRA destinations, non-existing paths and symlinked directories',async t=>{
  const f=fixture(t);
  await rejected(f.submit({},{folder:join(f.dir,'LoRAs')}),'LORA_DIRECTORY');
  await rejected(f.submit({},{folder:join(f.dir,'missing')}),'DIRECTORY_UNAVAILABLE');
  const link=join(f.dir,'link'); fs.symlinkSync(f.folder,link);
  await rejected(f.submit({},{folder:link}),'FILE_IO');
  assert.deepEqual(f.calls(),[]);
});

for(const [mode,code] of [['low','DISK_SPACE'],['html','HTTP_RESPONSE'],['denied','ACCESS_DENIED'],['bad','HASH_MISMATCH']]){
  test('failure handled without publishing: '+mode,async t=>{
    const f=fixture(t); f.mode(mode);
    await rejected(f.submit(),code);
    assert.equal(fs.existsSync(f.final),false);
    assert.ok(!f.seen.includes('registered'));
    if (mode==='low') assert.deepEqual(f.calls(),[]);
    if (mode==='bad') {
      assert.ok(fs.readdirSync(f.folder).some(s=>s.includes('.invalid-')));
      f.mode('ok'); await f.submit();
      assert.deepEqual(f.calls(),[0,0]);
    }
  });
}
