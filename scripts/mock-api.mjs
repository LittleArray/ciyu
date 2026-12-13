import http from 'node:http';
const port = Number(process.env.MOCK_PORT || 8098);
function analysisFor(word) {
  return {
    word,
    phonetic: '/ˈmɒk/',
    meaning: '测试释义',
    morphology: {
      parts: [
        { text: 'mock-', type: 'prefix', meaning: '模拟' },
        { text: word.slice(0, 4) || 'word', type: 'root', meaning: '词根示例' },
        { text: '-ed', type: 'suffix', meaning: '形容词后缀' }
      ],
      summary: `API 拆解：mock + ${word} → 测试解析`
    },
    root: {
      root: 'mock',
      origin: 'Node mock server',
      meaning: '模拟词根',
      related: [{ word: 'mockery', meaning: '嘲笑' }, { word: 'mockup', meaning: '模型' }]
    },
    examples: [
      { en: `This is a generated example for ${word}.`, zh: `这是为 ${word} 生成的例句。` },
      { en: `The ${word} API works.`, zh: `${word} 的接口正常。` }
    ],
    memoryTip: '这条解析来自本地 Node Mock OpenAPI。'
  };
}
http.createServer((req, res) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404, cors); res.end('not found'); return; }
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const prompt = (body.messages || []).map((m) => m.content || '').join('\n');
    let content;
    if (/Reply with exactly: OK/i.test(prompt)) {
      content = 'OK';
    } else {
      const match = prompt.match(/单词\s+([^\s（(]+)/);
      content = JSON.stringify(analysisFor(match ? match[1] : 'word'));
    }
    const out = JSON.stringify({
      id: 'chatcmpl-mock',
      object: 'chat.completion',
      model: body.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
    });
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(out) });
    res.end(out);
  });
}).listen(port, '127.0.0.1', () => console.log(`Mock OpenAPI http://127.0.0.1:${port}/v1`));
