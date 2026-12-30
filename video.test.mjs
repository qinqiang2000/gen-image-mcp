import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';

test('stdio: submit once, resume, save correct MP4, report busy without re-submitting', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'video-test-'));
  const image = join(dir, 'photo.jpg');
  await writeFile(image, Buffer.from('ffd8ffe012345678', 'hex'));
  const id = 'video_' + '1'.repeat(32);
  const sample = Buffer.from('000000106674797069736f6d00000200', 'hex');
  let submits = 0;
  const stub = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer fixture');
    assert.equal(req.headers['x-video-model'], 'gemini-video-gm');
    if (req.method === 'POST') {
      assert.equal(req.url, '/v1/videos');
      assert.ok(req.headers['idempotency-key']);
      let data = '';
      for await (const chunk of req) data += chunk;
      if (++submits === 1) {
        const body = JSON.parse(data);
        assert.equal(body.aspect_ratio, '9:16');
        assert.match(body.image, /^data:image\/jpeg;base64,/);
        res.writeHead(202, { 'Retry-After': '40' });
        return res.end(JSON.stringify({ id, status: 'queued' }));
      }
      res.writeHead(429);
      return res.end(JSON.stringify({ error: { code: 'video_in_progress', video_id: id } }));
    }
    if (req.url === `/v1/videos/${id}`) return res.end(JSON.stringify({ id, status: 'completed', size: '720x1280' }));
    assert.equal(req.url, `/v1/videos/${id}/content`);
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.end(sample);
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const child = spawn(process.execPath, [fileURLToPath(new URL('./index.mjs', import.meta.url))], {
    env: { IMAGE_API_BASE: `http://127.0.0.1:${stub.address().port}/v1`, IMAGE_API_KEY: 'fixture', VIDEO_OUTPUT_DIR: dir },
  });
  t.after(async () => { child.kill(); stub.close(); await rm(dir, { recursive: true }); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function call(name, args) {
    child.stdin.write(JSON.stringify({ id: ++seq, jsonrpc: '2.0', method: name ? 'tools/call' : 'tools/list', params: { name, arguments: args } })+'\n');
    const msg = JSON.parse((await lines.next()).value);
    assert.equal(msg.id, seq);
    return msg.result;
  }
  assert.deepEqual((await call()).tools.map(t => t.name), ['generate_image', 'generate_video', 'get_video']);
  assert.ok((await call('get_video', { video_id: '../test' })).isError);
  assert.ok((await call('generate_video', { prompt: 'waves', image_path: 'missing' })).isError);
  const pending = await call('generate_video', { prompt: 'waves', aspect_ratio: '9:16', image_path: image });
  assert.ok(pending.content[0].text.includes(id));
  const busy = await call('generate_video', { prompt: 'other' });
  assert.ok(busy.isError && busy.content[0].text.includes(id));
  const finished = await call('get_video', { video_id: id });
  assert.match(finished.content[0].text, /720x1280/);
  assert.equal(submits, 2);
  const mp4 = (await readdir(dir)).find(n => n.endsWith('.mp4'));
  assert.deepEqual(await readFile(join(dir, mp4)), sample);
});
