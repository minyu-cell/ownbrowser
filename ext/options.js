const $ = (id) => document.getElementById(id);
chrome.storage.local.get(['name']).then((s) => { $('name').value = s.name || ''; });
chrome.runtime.sendMessage({ q: 'status' }).then((r) => { $('st').textContent = r && r.connected ? `연결됨 (${r.name})` : '서버 없음 — MCP 서버가 켜지면 자동 연결'; }).catch(() => { $('st').textContent = '?'; });
$('save').onclick = async () => { await chrome.storage.local.set({ name: $('name').value.trim() }); await chrome.runtime.sendMessage({ q: 'reconnect' }); $('st').textContent = '저장 — 다시 연결 중'; };
