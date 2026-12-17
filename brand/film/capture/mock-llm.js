// A scripted OpenAI-compatible model on 127.0.0.1:8080 (where the llamacpp provider looks).
const http = require('node:http');
const fs = require('node:fs');
const SCRIPT = JSON.parse(fs.readFileSync(__dirname + '/script.json', 'utf8'));
const log = fs.createWriteStream(__dirname + '/mock-llm.log', { flags: 'a' });
function pick(messages) {
  const users = messages.filter((m) => m.role === 'user');
  let last = users.length ? users[users.length - 1].content : '';
  if (Array.isArray(last)) last = last.map((p) => p.text || '').join(' ');
  const l = String(last).toLowerCase();
  for (const s of SCRIPT) if (s.match.some((k) => l.includes(k))) return s;
  return SCRIPT[SCRIPT.length - 1];
}
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    log.write(`\n=== ${req.method} ${req.url}\n${body.slice(0, 6000)}\n`);
    if (req.url.includes('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: 'DeepSeek-R1-Distill-Qwen-7B-Q4_K_M', object: 'model' }, { id: 'DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M', object: 'model' }] })); }
    let j = {}; try { j = JSON.parse(body); } catch {}
    const s = pick(j.messages || []);
    const text = s.reply;
    const id = 'chatcmpl-' + Date.now();
    if (j.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      await new Promise((r) => setTimeout(r, s.think ?? 900));
      const toks = text.match(/\s*\S+/g) || [];
      for (const t of toks) {
        res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: j.model, choices: [{ index: 0, delta: { content: t }, finish_reason: null }] })}\n\n`);
        await new Promise((r) => setTimeout(r, (s.pace ?? 55) + Math.random() * 30));
      }
      res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: j.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: toks.length, total_tokens: 900 + toks.length } })}\n\n`);
      res.end('data: [DONE]\n\n');
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id, object: 'chat.completion', model: j.model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } }));
    }
  });
}).listen(8080, '127.0.0.1', () => console.log('mock llm on 8080'));
