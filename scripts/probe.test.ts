import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { comfy, injectReference, outputsOf, pixelSheet } from './probe.ts';

test('updates only the configured LoadImage input, without mutating template', () => {
  const original = { '1': { class_type: 'LoadImage', inputs: { image: 'old.png', extra: 1 } },
    '2': { class_type: 'SaveImage', inputs: {} } };
  assert.deepEqual(injectReference(original,'1','new.png')['1']?.inputs, { image:'new.png', extra:1 });
  assert.equal(original['1'].inputs.image, 'old.png');
  assert.throws(() => injectReference(original, '2', 'new.png'), /LoadImage/);
});

test('selects final output only from nominated node', () => {
  const a = { filename:'a.png', subfolder:'', type:'output' };
  const g = { filename:'walk.mp4', subfolder:'runs', type:'output' };
  const x = { '9': { images:[a, {...a, type:'temp'}, {...a, filename:'../no.png'}], gifs:[g], text:'metadata' },
    '10': { images:[{...a, filename:'other.png'}] } };
  assert.deepEqual(outputsOf(x,'9'),[a,g]);
  assert.deepEqual(outputsOf(x,'missing'),[]);
});

test('actual ImageMagick: three 64×64 transparent cells, bounded colors, reproducible bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zc-pixel-'));
  try {
    const cmd = process.env.MAGICK_BIN ?? 'magick';
    const sample = join(dir,'input.png');
    execFileSync(cmd, ['-size','384x128','xc:none','-fill','#263b54',
      '-draw','rectangle 40,48 87,115 rectangle 176,48 209,115 rectangle 296,48 343,115',
      '-fill','#eab779','-draw','circle 64,32 64,15 ellipse 192,32 12,17 0,360 circle 320,32 320,15',
      '-fill','#ef6860','-draw','rectangle 45,57 82,65 rectangle 179,57 206,65 rectangle 301,57 338,65', sample]);
    const dest = join(dir,'r1');
    const second = join(dir,'r2');
    await pixelSheet(sample,dest);
    await pixelSheet(sample,second);
    const manifest = JSON.parse(await readFile(join(dest,'manifest.json'),'utf8'));
    assert.equal(manifest.artifacts[0].width,192);
    assert.equal(manifest.artifacts[0].height,64);
    assert.ok(manifest.colorCount <= 16);
    assert.deepEqual(manifest.anchor,{x:32,y:63});
    const corner = execFileSync(cmd, [join(dest,'pixel.png'),'-format','%[fx:p{0,0}.a]','info:'],{encoding:'utf8'});
    assert.equal(Number(corner), 0);
    assert.deepEqual(await readFile(join(dest,'pixel.png')),await readFile(join(second,'pixel.png')));
    await assert.rejects(pixelSheet(sample,dest), /EEXIST/);
  } finally {
    await rm(dir,{ recursive:true, force:true });
  }
});

test('Comfy HTTP contract on loopback (transport fixture, not model inference)', async () => {
  const dir = await mkdtemp(join(tmpdir(),'zc-comfy-'));
  const paths: string[] = [];
  let queuedImage: string | undefined;
  let outputQuery: URLSearchParams | undefined;
  const server = createServer(async (req,res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    paths.push((req.method ?? '') + ' ' + url.pathname);
    if (url.pathname === '/view') {
      outputQuery = url.searchParams;
      return res.end('output bytes');
    }
    res.setHeader('Content-Type','application/json');
    if (url.pathname === '/upload/image') {
      for await (const _ of req) { /* drain upload */ }
      return res.end(JSON.stringify({ name:'saved-reference.png', subfolder:'', type:'input' }));
    }
    if (url.pathname === '/prompt') {
      const body: Buffer[] = [];
      for await (const chunk of req) body.push(chunk);
      queuedImage = JSON.parse(Buffer.concat(body).toString()).prompt['1'].inputs.image;
      return res.end(JSON.stringify({ prompt_id:'test-id' }));
    }
    if (url.pathname === '/history/test-id') {
      return res.end(JSON.stringify({ 'test-id': {
        status:{ status_str:'success', completed:true },
        outputs:{ '2':{ gifs:[{ filename:'walk.mp4', subfolder:'test', type:'output' }] } }
      } }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  const oldUrl = process.env.COMFYUI_URL;
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    process.env.COMFYUI_URL = 'http://127.0.0.1:' + address.port;
    const file = join(dir,'source.png');
    const workflow = join(dir,'workflow.json');
    await writeFile(file,'fixture bytes');
    await writeFile(workflow,JSON.stringify({
      '1':{ class_type:'LoadImage', inputs:{ image:'old.png' } },
      '2':{ class_type:'VideoSave', inputs:{} },
    }));
    const out = join(dir,'out');
    await comfy(file,workflow,'1','2',out,'animation');
    assert.deepEqual(paths,['POST /upload/image','POST /prompt','GET /history/test-id','GET /view']);
    assert.equal(queuedImage,'saved-reference.png');
    assert.equal(outputQuery?.get('filename'),'walk.mp4');
    assert.equal(await readFile(join(out,'01.mp4'),'utf8'),'output bytes');
    const job = JSON.parse(await readFile(join(out,'job.json'),'utf8'));
    assert.equal(job.id,'test-id');
    assert.equal(job.inputSha256.length,64);
    const manifest = JSON.parse(await readFile(join(out,'manifest.json'),'utf8'));
    assert.equal(manifest.artifacts[0].filename,'01.mp4');
    assert.equal(manifest.artifacts[0].sha256.length,64);
  } finally {
    if (oldUrl === undefined) delete process.env.COMFYUI_URL;
    else process.env.COMFYUI_URL = oldUrl;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir,{ recursive:true, force:true });
  }
});
