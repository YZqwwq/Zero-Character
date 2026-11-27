import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const run = promisify(execFile);
const sha256 = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const maxFile = 32 * 1024 * 1024;

type Artifact = { filename: string; subfolder: string; type: string };
type Workflow = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
type Job = {
  status?: { status_str?: string; completed?: boolean };
  outputs?: Record<string, Record<string, unknown>>;
};

export function injectReference(workflow: Workflow, node: string, filename: string): Workflow {
  const load = workflow[node];
  if (load?.class_type !== 'LoadImage' || typeof load.inputs?.image !== 'string') {
    throw new Error('参考图节点必须是 API 格式工作流里的 LoadImage，且含 image 字段。');
  }
  return { ...workflow, [node]: { ...load, inputs: { ...load.inputs, image: filename } } };
}

export function outputsOf(outputs: Job['outputs'], node: string): Artifact[] {
  return Object.values(outputs?.[node] ?? {}).flatMap(value => Array.isArray(value) ? value : [])
    .filter((v): v is Artifact => typeof v?.filename === 'string' &&
      typeof v.subfolder === 'string' && v.type === 'output' &&
      !/[\\/]/.test(v.filename) && /\.(png|webp|jpe?g|gif|webm|mp4)$/i.test(v.filename));
}

async function boundedRead(file: string) {
  if ((await stat(file)).size > maxFile) throw new Error('输入文件超过 32 MiB。');
  return readFile(file);
}

async function saveOut(dir: string, name: string, data: Uint8Array | string) {
  await writeFile(join(dir, name), data, { flag: 'wx' });
}

export async function pixelSheet(input: string, dir: string, cell = 64, colors = 16) {
  if (!Number.isSafeInteger(cell) || cell < 16 || cell > 256 ||
      !Number.isSafeInteger(colors) || colors < 2 || colors > 64) {
    throw new Error('格宽须为 16–256，色数须为 2–64。');
  }
  const inputPath = resolve(input);
  if (!/\.(png|webp|jpe?g)$/i.test(inputPath)) throw new Error('像素转换只接收 PNG、WebP 或 JPEG。');
  const source = await boundedRead(inputPath);
  const command = process.env.MAGICK_BIN ?? 'magick';
  const opts = { timeout: 30_000 };
  const sourceFormat = ({'.png':'PNG','.webp':'WEBP','.jpg':'JPEG','.jpeg':'JPEG'})[extname(inputPath).toLowerCase()];
  const image = sourceFormat + ':' + inputPath + '[0]';
  const limits = ['-limit','memory','256MiB','-limit','map','512MiB','-limit','disk','512MiB'];
  const { stdout } = await run(command, ['identify', ...limits, '-ping', '-format', '%w %h', image], opts);
  const [width, height] = stdout.trim().split(/\s+/).map(Number);
  if (!(width > 0 && height > 0 && width <= 4096 && height <= 4096 && width % 3 === 0)) {
    throw new Error('输入须为三列等宽的单行三视图，宽度可被 3 整除，长宽不超过 4096。');
  }
  await mkdir(dir, { recursive: false });
  const output = join(resolve(dir), 'pixel.png');
  await run(command, [...limits, image, '-crop', '3x1@', '+repage',
    '-filter', 'point', '-resize', cell + 'x' + cell, '-background', 'none',
    '-gravity', 'south', '-extent', cell + 'x' + cell, '+append',
    '-alpha', 'on', '+dither', '-colors', String(colors), 'PNG32:' + output], opts);
  const data = await readFile(output);
  const { stdout: result } = await run(command,
    ['identify', '-format', '%w %h %k', output], opts);
  const [w, h, count] = result.trim().split(/\s+/).map(Number);
  if (w !== 3 * cell || h !== cell || count > colors) {
    throw new Error('输出尺寸或实际颜色数不合格：' + result);
  }
  await saveOut(dir, 'manifest.json', JSON.stringify({
    kind: 'pixel-processing', input: basename(input), inputSha256: sha256(source),
    artifacts: [{ filename: 'pixel.png', sha256: sha256(data), width: w, height: h }],
    cell, paletteLimit: colors, colorCount: count, order: ['front','side','back'],
    anchor: { x: Math.floor(cell / 2), y: cell - 1 }, method: 'nearest-neighbour, shared quantization',
    note: '保留原有透明，或为留白补透明；不会自行抠除源图背景。'
  }, null, 2) + '\n');
}

export async function comfy(input: string, template: string, loadNode: string, outputNode: string,
  dir: string, kind: 'turnaround' | 'animation') {
  const timeout = Number(process.env.COMFYUI_TIMEOUT_MS ?? 600_000);
  if (!Number.isSafeInteger(timeout) || timeout < 1_000 || timeout > 3_600_000) {
    throw new Error('COMFYUI_TIMEOUT_MS 须在 1000–3600000 之间。');
  }
  const endpoint = process.env.COMFYUI_URL;
  if (!endpoint) throw new Error('请用环境变量 COMFYUI_URL 指定可信的本地或自托管 ComfyUI。');
  const base = new URL(endpoint.endsWith('/') ? endpoint : endpoint + '/');
  if (!['https:','http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('COMFYUI_URL 须为不含凭据、查询或片段的 HTTP(S) 地址。');
  }
  const imageTypes: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
  const extension = extname(input).toLowerCase();
  const mime = imageTypes[extension];
  if (!mime) throw new Error('参考图须为 PNG、WebP 或 JPEG。');
  const [source, workflowBytes] = await Promise.all([boundedRead(input), boundedRead(template)]);
  const workflow = JSON.parse(workflowBytes.toString('utf8')) as Workflow;
  const name = 'zero-character-' + randomUUID() + extension;
  injectReference(workflow, loadNode, name);
  if (!workflow[outputNode]?.class_type) throw new Error('找不到指定的输出节点。');
  await mkdir(dir, { recursive: false });
  async function request(path: string, init: RequestInit = {}) {
    const r = await fetch(new URL(path, base), { ...init, redirect:'error', signal:AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(path.split('?')[0] + ': HTTP ' + r.status +
      ' ' + (await r.text()).slice(0, 500));
    return r;
  }
  const form = new FormData();
  form.set('image', new Blob([new Uint8Array(source)], { type: mime }), name);
  form.set('type', 'input');
  const uploaded = await (await request('upload/image', { method:'POST', body:form })).json() as { name?:string; subfolder?:string };
  if (!uploaded.name || /[\\/]/.test(uploaded.name) || uploaded.subfolder) {
    throw new Error('ComfyUI 上传返回了不支持的文件位置。');
  }
  const prompt = injectReference(workflow, loadNode, uploaded.name);
  const accepted = await (await request('prompt', {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ prompt }),
  })).json() as {prompt_id?:string; node_errors?:unknown};
  const id = accepted.prompt_id;
  if (!id) throw new Error('没有返回 prompt_id：' + JSON.stringify(accepted.node_errors));
  const started = Date.now();
  await saveOut(dir, 'job.json', JSON.stringify({ id, kind, templateSha256: sha256(workflowBytes),
    inputSha256: sha256(source), loadNode, outputNode, started: new Date(started).toISOString() }, null, 2) + '\n');
  while (Date.now() - started < timeout) {
    const jobs = await (await request('history/' + encodeURIComponent(id))).json() as Record<string, Job>;
    const job = jobs[id];
    const status = job?.status?.status_str;
    if (status && status !== 'success') throw new Error('ComfyUI 任务未成功：' + id + ' (' + status + ')');
    if (job?.status?.completed) {
      const items = outputsOf(job.outputs, outputNode);
      if (!items.length) throw new Error('输出节点没有可下载的图像或视频：' + id);
      const artifacts: Array<{ filename: string; sha256: string; bytes: number }> = [];
      for (const [index, item] of items.entries()) {
        const query = new URLSearchParams({ filename: item.filename, subfolder: item.subfolder, type: item.type });
        const response = await request('view?' + query.toString());
        const reader = response.body?.getReader();
        if (!reader) throw new Error('产物下载响应没有正文。');
        const chunks: Uint8Array[] = [];
        let length = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > maxFile) { await reader.cancel(); throw new Error('产物超过 32 MiB。'); }
          chunks.push(value);
        }
        if (!length) throw new Error('产物下载为空。');
        const data = Buffer.concat(chunks);
        const filename = String(index + 1).padStart(2,'0') + extname(item.filename).toLowerCase();
        await saveOut(dir, filename, data);
        artifacts.push({ filename, sha256: sha256(data), bytes: data.length });
      }
      await saveOut(dir, 'manifest.json', JSON.stringify({ id, kind, elapsedMs: Date.now() - started, artifacts }, null, 2) + '\n');
      return;
    }
    await sleep(Math.min(2000, Math.max(0, timeout - (Date.now() - started))));
  }
  throw new Error('等待超时；后端任务可能仍在运行，先用 job.json 中的 ID 检查，不要盲目重试。');
}

async function main(args: string[]) {
  const [kind, ...rest] = args;
  if (kind === 'pixel' && rest.length >= 2 && rest.length <= 4) {
    const [file, dir, cell, colors] = rest;
    return pixelSheet(file, dir, cell === undefined ? undefined : Number(cell),
      colors === undefined ? undefined : Number(colors));
  }
  if ((kind === 'turnaround' || kind === 'animation') && rest.length === 5) {
    const [file, template, load, output, dir] = rest;
    return comfy(file, template, load, output, dir, kind);
  }
  throw new Error('用法：npm run probe -- pixel <图像> <新输出目录> [格宽] [色数]\n' +
    '或 npm run probe -- <turnaround|animation> <参考图> <API工作流.json> <LoadImage节点ID> <输出节点ID> <新输出目录>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
