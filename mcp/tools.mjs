const s = (d, x = {}) => ({ type: 'string', description: d, ...x });
const n = (d, x = {}) => ({ type: 'number', description: d, ...x });
const b = (d) => ({ type: 'boolean', description: d });
const int = (d, x = {}) => ({ type: 'integer', description: d, ...x });
const e = (vals, d) => ({ type: 'string', enum: vals, description: d });
const obj = (props, req, d) => ({ type: 'object', properties: props, ...(req ? { required: req } : {}), ...(d ? { description: d } : {}) });
const XY = (d, req = true) => obj({ x: n('x'), y: n('y') }, req ? ['x', 'y'] : null, d);
const MODS = obj({ altKey: b('Alt'), ctrlKey: b('Ctrl'), metaKey: b('Cmd'), shiftKey: b('Shift') }, null, '누르고 있을 보조키');

const BR = { browser: s('보통 비움 — chrome_select_browser 로 고른 브라우저(하나뿐이면 그것). 이름(u8 등)이나 확장 이름을 넣으면 그쪽으로.') };
const TAB = { tabId: n('대상 탭 번호. 비우면 작업 탭(이 서버가 마지막으로 열거나 쓴 탭, 10분 이내) → 없으면 보이는 탭') };
const WIN = { windowId: n('tabId 가 없을 때 이 창의 보이는 탭을 고른다') };
const SEL = { selector: s('CSS 선택자 또는 XPath'), selectorType: e(['css', 'xpath'], '선택자 종류(기본 css)') };
const FRAME = { frameId: n('iframe 번호(같은 출처 iframe 은 ref 로도 됨)') };
const BG = { background: b('백그라운드 유지 — 기본이 이미 백그라운드') };
const COMP = { computer: s('컴퓨터 이름/ID — 이 맥 하나뿐이라 비워 둔다') };
const APP = { app: s('앱 이름(예: Calculator, Microsoft Excel) 또는 번들 ID') };
const WID = { window_id: s('desktop_app windows 로 받은 창 ID') };

const T = [];
const def = (name, description, properties, required = []) => T.push({ name, description, inputSchema: { type: 'object', properties, required } });

def('chrome_list_browsers', '연결된 브라우저 목록(자체 조종기 프로필 u0~u9 중 켜진 것 + 확장이 붙은 평소 크롬·웨일). hint 를 주면 열린 탭 도메인을 보고 하나를 추천한다.', { hint: s('찾는 사이트·계정·할 일 (예: "naver.com 블로그")') });
def('chrome_select_browser', '이 세션이 쓸 브라우저 하나를 고른다. 이후 browser 없이 부르면 그 브라우저로 간다.', { browser: s('chrome_list_browsers 의 이름(u8, 확장 이름 등)') }, ['browser']);
def('chrome_add_browser', '아직 목록에 없는 브라우저 연결. which 가 u0~u9 면 그 자체 조종기 프로필을 창 없이 켠다. 그 밖이면 확장 설치 순서를 돌려준다.', { which: s('사용자가 말한 브라우저 — 예: "u3", "평소 크롬", "웨일"') });

def('chrome_navigate', '주소를 연다. 기본은 백그라운드 새 탭(앞으로 안 가져옴)이고 그 탭이 작업 탭이 된다. url 에 back/forward 를 주면 기록 이동, refresh=true 면 새로고침.', { ...BG, ...BR, height: n('새 창 높이(주면 새 창)'), newWindow: b('새 창으로 열기(기본 false)'), refresh: b('작업 탭(또는 tabId) 새로고침'), ...TAB, url: s('열 주소 또는 back / forward'), width: n('새 창 너비(주면 새 창)'), ...WIN });
def('chrome_switch_tab', '탭을 앞으로 가져와 보이게 하고 작업 탭으로 삼는다.', { ...BR, tabId: n('탭 번호'), windowId: n('그 탭의 창 번호') }, ['tabId']);
def('chrome_close_tabs', '탭 닫기. 아무것도 안 주면 작업 탭을 닫는다.', { ...BR, tabIds: { type: 'array', items: { type: 'number' }, description: '닫을 탭 번호들' }, url: s('이 주소(일부)와 맞는 탭 닫기') });
def('get_windows_and_tabs', '브라우저의 창·탭 목록. agentTab 표시가 도구가 기본으로 쓰는 탭.', { ...BR });
def('chrome_done', '이번 요청의 브라우저 일이 끝났음을 알린다 — 이 서버가 연 탭을 닫고 녹화·캡처·커서를 정리한다. 마지막에 한 번.', {});

def('chrome_get_web_content', '페이지의 보이는 글(또는 HTML)을 읽는다. url 을 주면 백그라운드 탭으로 열고 읽는다.', { ...BG, ...BR, htmlContent: b('HTML 로 받기(기본 false)'), selector: s('이 요소만(같은 출처 iframe 도 찾음)'), ...TAB, textContent: b('글로 받기(기본 true)'), url: s('열고 읽을 주소') });
def('chrome_read_page', '페이지 요소(버튼·링크·입력칸·글)를 ref 와 함께 나열한다. 기본은 화면에 보이는 부분, filter=all 은 전체, interactive 는 조작 요소만. 같은 출처 iframe 안은 f번호_ref_번호.', { ...BR, depth: n('최대 깊이'), filter: s('interactive | all (기본: 화면 안)'), refId: s('이 ref 아래만'), ...TAB, ...WIN });
def('chrome_screenshot', '스크린샷. 기본은 PNG 로 저장하고 경로를 돌려준다. storeBase64=true 면 그림으로 돌려준다.', { background: b('앞으로 안 가져오고 찍기(이 서버는 항상 이 방식)'), ...BR, fullPage: b('페이지 전체'), height: n('출력 높이(기본 600)'), name: s('저장 파일 이름'), savePng: b('PNG 로 저장(기본 true)'), selector: s('이 요소만 찍기'), storeBase64: b('그림 데이터로 돌려주기'), ...TAB, width: n('출력 너비(기본 800)'), ...WIN });
def('chrome_console', '콘솔 출력 읽기. snapshot(기본) = 2초 모아서, buffer = 탭별로 계속 모아 둔 것을 바로.', { ...BG, ...BR, buffer: b('mode=buffer 와 같음'), clear: b('buffer: 읽기 전에 비우기'), clearAfterRead: b('buffer: 읽은 뒤 비우기'), includeExceptions: b('잡히지 않은 예외 포함(기본 true)'), limit: n('최대 개수'), maxMessages: n('snapshot 최대 개수(기본 100)'), mode: e(['snapshot', 'buffer'], '모으는 방식'), onlyErrors: b('오류만'), pattern: s('정규식 거르기 (/패턴/플래그 가능)'), ...TAB, url: s('열고 모을 주소'), ...WIN });

def('chrome_click_element', '요소 한 번 클릭 — ref(chrome_read_page), 선택자, 좌표 중 하나로.', { ...BR, button: e(['left', 'right', 'middle'], '버튼(기본 left)'), coordinates: XY('화면 좌표'), double: b('더블클릭'), ...FRAME, modifiers: MODS, ref: s('chrome_read_page 의 ref (선택자보다 우선)'), ...SEL, ...TAB, timeout: n('요소 기다리는 시간 ms(기본 5000)'), waitForNavigation: b('클릭 뒤 페이지 이동 끝까지 기다리기'), ...WIN });
def('chrome_fill_or_select', '입력칸·선택상자·체크박스·라디오·글쓰기 영역에 값 넣기. 결과에 들어갔는지(verified)가 나온다.', { ...BR, ...FRAME, mode: e(['replace', 'append'], 'replace(기본)=바꾸기, append=뒤에 붙이기'), ref: s('ref (선택자보다 우선)'), ...SEL, ...TAB, value: { type: ['string', 'number', 'boolean'], description: '넣을 값 — 체크박스는 true/false, 선택상자는 값이나 보이는 글' }, ...WIN }, ['value']);
def('chrome_keyboard', '키 입력 — 단일 키(Enter·Tab), 조합(Ctrl+C, Shift+Tab), 또는 글자.', { ...BR, delay: n('글자 사이 ms(기본 50)'), ...FRAME, keys: s('예: "Enter", "Cmd+A", "Hello World"'), ...SEL, ...TAB, ...WIN }, ['keys']);
def('chrome_computer', '마우스·키보드·스크린샷을 한 도구로. action: left_click | right_click | double_click | triple_click | left_click_drag | scroll | scroll_to | type | key | fill | fill_form | hover | wait | resize_page | zoom | screenshot. 진짜 마우스는 안 움직이고 탭 안에만 입력한다.', {
  action: s('할 동작'), appear: b('wait+text: 나타나기(true, 기본)/사라지기(false)'), background: b('필요 없음 — 늘 백그라운드'), ...BR,
  coordinates: obj({ x: n('x'), y: n('y') }, null, '좌표(최근 스크린샷 기준이면 그 크기로 환산)'), duration: n('wait 초(최대 30)'),
  elements: { type: 'array', description: 'fill_form: ref+값 목록', items: obj({ ref: s('ref'), value: s('값') }, ['ref', 'value']) },
  height: n('resize_page 높이'), modifiers: MODS, ref: s('ref (좌표보다 우선)'),
  region: obj({ x0: n('왼'), x1: n('오른'), y0: n('위'), y1: n('아래') }, ['x0', 'y0', 'x1', 'y1'], 'zoom 영역'),
  repeat: n('key 반복 횟수(1~100)'), scrollAmount: n('스크롤 칸 수(1~10, 기본 3)'), scrollDirection: s('up | down | left | right'),
  selector: s('fill 용 CSS 선택자'), startCoordinates: obj({ x: n('x'), y: n('y') }, null, '끌기 시작점'), startRef: s('끌기 시작 ref'),
  ...TAB, text: s('type: 입력 글 / key: 공백으로 나눈 키들("Backspace Enter", "cmd+a") / wait: 기다릴 글'), timeout: n('wait+text 제한 ms(기본 10000, 최대 120000)'),
  value: { oneOf: [{ type: 'string' }, { type: 'boolean' }, { type: 'number' }], description: 'fill 값' }, width: n('resize_page 너비'),
}, ['action']);
def('chrome_javascript', '탭에서 자바스크립트를 실행하고 결과를 돌려준다(async 함수 본문 — await·return 가능). 결과의 비밀값(토큰·쿠키·비밀번호 모양)은 가리고 길면 자른다.', { ...BR, code: s('실행할 코드'), maxOutputBytes: n('최대 출력 바이트(기본 51200)'), ...TAB, timeoutMs: n('제한 ms(기본 15000)') }, ['code']);
def('chrome_handle_dialog', '알림창(alert·confirm·prompt·떠나기 확인)에 답한다. accept=확인, dismiss=취소.', { action: s('accept | dismiss'), ...BR, promptText: s('prompt 에 넣을 글'), tabId: n('알림창이 뜬 탭(기본 작업 탭)') }, ['action']);
def('chrome_upload_file', '파일 입력칸에 파일 올리기. base64Data 또는 fileUrl(먼저 받아 옴). 로컬 경로는 받지 않는다.', { base64Data: s('파일 내용 base64'), ...BR, fileName: s('파일 이름(기본 uploaded-file)'), fileUrl: s('받아서 올릴 http(s) 주소'), multiple: b('여러 파일 입력칸'), selector: s('input[type=file] 선택자'), ...TAB, ...WIN }, ['selector']);
def('chrome_request_element_selection', '사람에게 페이지에서 요소를 직접 골라 달라고 한다(패널이 뜨고 클릭으로 고름). 세 번쯤 못 찾았을 때만.', { ...BR, requests: { type: 'array', minItems: 1, description: '고를 요소 목록(하나당 하나)', items: obj({ description: s('자세한 안내'), id: s('식별자(비우면 자동)'), name: s('짧은 이름') }, ['name']) }, ...TAB, timeoutMs: n('제한 ms(기본 180000, 최대 600000)'), ...WIN }, ['requests']);
def('chrome_request_user_consent', '카메라·마이크·위치를 쓰기 전에 사용자 허락을 받는다. mcp/consent.json 에 켜 둔 권한이면 바로 허락, 아니면 맥 확인창으로 묻는다(60초).', { action: e(['camera', 'microphone', 'geolocation'], '쓸 권한'), ...BR, reason: s('사용자에게 보일 이유') }, ['action', 'reason']);

def('chrome_network_capture', '네트워크 기록. start 로 시작, stop 으로 끝내고 결과 받기. needResponseBody=true 면 응답 본문까지.', { action: e(['start', 'stop'], '시작/끝'), ...BR, inactivityTimeout: n('조용하면 멈춤 ms(기본 60000, 0=끔)'), includeStatic: b('그림·스크립트·스타일도(기본 false)'), maxCaptureTime: n('최대 기록 ms(기본 180000)'), needResponseBody: b('응답 본문 받기'), url: s('start: 이 주소를 열면서 기록') }, ['action']);
def('chrome_network_request', '그 사이트 쿠키를 실은 채로 브라우저 안에서 HTTP 요청을 보낸다(로그인한 사용자로).', { body: s('본문'), ...BR, formData: { type: 'object', description: 'multipart: { fields?, files?: [{name, fileUrl?|base64Data?, filename?, contentType?}] }' }, headers: { type: 'object', description: '헤더' }, method: s('방식(기본 GET)'), timeout: n('제한 ms(기본 30000)'), url: s('주소') }, ['url']);
def('chrome_handle_download', '다운로드를 기다렸다가 정보(id·파일·주소·상태·크기)를 돌려준다. 이 도구를 부르기 직전 30초 안에 시작된 다운로드도 잡는다.', { ...BR, filenameContains: s('파일 이름·주소에 들어 있는 글'), timeoutMs: n('제한 ms(기본 60000, 최대 300000)'), waitForComplete: b('끝날 때까지(기본 true)') });

def('chrome_bookmark_add', '북마크 추가(확장 연결 브라우저만).', { ...BR, createFolder: b('폴더가 없으면 만들기'), parentId: s('폴더 경로("Work/Projects") 또는 ID — 기본 북마크바'), title: s('제목(기본: 페이지 제목)'), url: s('주소(기본: 작업 탭)') });
def('chrome_bookmark_delete', '북마크 삭제(확장 연결 브라우저만). bookmarkId 또는 url.', { bookmarkId: s('북마크 ID'), ...BR, title: s('url 로 지울 때 제목으로 좁히기'), url: s('주소') });
def('chrome_bookmark_search', '북마크 찾기(제목·주소).', { ...BR, folderPath: s('이 폴더 안만'), maxResults: n('최대 개수(기본 50)'), query: s('찾을 글(비우면 전부)') });
def('chrome_history', '방문 기록 찾기.', { ...BR, endTime: s('끝 시각 — ISO, "1 day ago", now/today/yesterday (기본 지금)'), excludeCurrentTabs: b('지금 열린 탭 주소 빼기'), maxResults: n('최대 개수(기본 100)'), startTime: s('시작 시각(기본 24시간 전)'), text: s('찾을 글') });

def('chrome_demo_cursor', '녹화용 가짜 커서. show=표시, play=단계 실행(startAt 으로 시작 시각 맞춤), status=단계 기록·창 위치, title=창 제목 표식, hide=지우기. 단계: move/click/type/key/scroll/wait/mark. 커서는 호를 그리며 움직이고 클릭 때 주황 원이 퍼지며 한 글자씩 친다. 진짜 마우스는 그대로.', {
  action: e(['show', 'play', 'status', 'title', 'hide'], '할 일'), ...BR, scrollTop: b('play: 시작 1초 전 맨 위로'), start: { type: 'array', items: { type: 'number' }, description: 'play: 시작 커서 위치 [x, y]' },
  startAt: n('play: 시작 시각 epoch ms'),
  steps: { type: 'array', description: 'play: 최대 200 단계', items: obj({
    by: n('scroll: 픽셀(음수=위)'), clear: b('type: 먼저 비우기'), fx: n('요소 안 가로 위치 비율(기본 0.35)'), key: s('key: Enter·Tab·Escape…'), label: s('기록 이름(mark 는 필수)'),
    ms: n('wait: ms / move·click·scroll: 움직임 시간'), msPer: n('type: 글자당 ms(기본 70)'), op: e(['move', 'click', 'type', 'key', 'scroll', 'wait', 'mark'], '단계 종류'),
    target: { description: 'type/key 대상: 선택자·[x,y]·{x,y}' }, text: s('type: 칠 글'), to: { description: 'move/click/scroll 대상: 선택자·[x,y]·{x,y}' },
  }, ['op']) },
  ...TAB, title: s('title: 임시 창 제목(빈 글이면 원래대로)'), ...WIN, x: n('show: x'), y: n('show: y'),
}, ['action']);
def('chrome_gif_recorder', '탭을 GIF 로 녹화. start=초당 프레임, auto_start=도구 동작마다 한 장, stop=저장, status, capture=수동 한 장, clear, export=저장본 내려받기/끌어다 올리기.', {
  action: e(['start', 'stop', 'status', 'auto_start', 'capture', 'clear', 'export'], '할 일'), annotation: s('capture: 프레임에 쓸 글'), ...BR,
  captureDelayMs: n('auto: 동작 뒤 찍기까지 ms(기본 150)'), coordinates: XY('export(download=false): 놓을 좌표'), download: b('export: 내려받기(기본 true) / false=끌어다 올리기'),
  durationMs: n('start: 최대 길이 ms(기본 5000, 최대 60000)'), enhancedRendering: { type: 'object', description: 'auto: 클릭 표시·끌기 경로·라벨 덧그리기(true 면 전부)' }, filename: s('파일 이름(확장자 없이)'),
  fps: n('start: 초당 프레임(1~30, 기본 5)'), frameDelayCs: n('auto: 프레임당 표시 1/100초(기본 20)'), height: n('GIF 높이(기본 600, 최대 1080)'), maxColors: n('색 수(기본 256)'),
  maxFrames: n('최대 프레임(기본 start 50 / auto 100, 최대 300)'), ref: s('export: 놓을 요소 ref'), selector: s('export: 놓을 요소 선택자'), ...TAB, width: n('GIF 너비(기본 800, 최대 1920)'),
}, ['action']);
def('desktop_record', '창 하나를 MP4 로 녹화. 1) chrome_demo_cursor title 로 표식, 2) start(marker·seconds·start_at) — 표식이 붙은 브라우저 탭이면 CDP 화면 전송으로(권한·앞으로 가져오기 불필요), 맥 앱 창이면 ScreenCaptureKit 녹화기로, 3) status(wait_ms) 로 끝 확인. 파일 ~/Movies/ownbrowser/rec-<시각>.mp4.', {
  action: e(['start', 'status', 'stop'], '할 일'), ...COMP, id: s('status/stop: start 가 준 id'), marker: s('start: 창 제목 표식(__rec_ + 영문·숫자·_·-)', { pattern: '^__rec_[A-Za-z0-9_-]{1,74}$' }),
  seconds: n('start: 길이(초)', { minimum: 1, maximum: 600 }), start_at: int('start: 시작 시각 epoch ms(60초 안). 녹화는 1.5초 먼저 시작'), wait_ms: int('status: 끝날 때까지 최대 ms', { minimum: 0, maximum: 45000 }),
}, ['action']);

def('performance_start_trace', '작업 탭에서 성능 추적 시작(CDP Tracing). reload 면 시작 뒤 새로고침, autoStop 이면 durationMs 뒤 자동 종료.', { autoStop: b('자동 종료(기본 false)'), ...BR, durationMs: n('자동 종료 ms(기본 5000)'), reload: b('시작 뒤 캐시 무시 새로고침') });
def('performance_stop_trace', '성능 추적을 끝내고 요약을 돌려준다. 기본으로 ~/Downloads 에 JSON 저장.', { ...BR, filenamePrefix: s('저장 파일 앞이름'), saveToDownloads: b('저장(기본 true)') });
def('performance_analyze_insight', '마지막 추적의 요약(로드 시점·FCP·LCP·긴 작업·레이아웃 이동·큰 요청).', { ...BR, insightName: s('보고 싶은 항목 이름(참고용)'), timeoutMs: n('제한 ms(기본 60000)') });

def('chrome_emulate', '작업 탭을 모바일 기기·느린 인터넷·느린 CPU·다크 모드·위치로 흉내 낸다. 부를 때마다 전체를 새로 설정 — 안 준 항목은 끈다(아무것도 안 주면 전부 원래대로). userAgent·기기 바꾼 뒤엔 reload:true 라야 사이트가 모바일 화면을 준다.', { ...BR, ...TAB, device: e(['iphone', 'galaxy', 'desktop'], '기기 묶음: iphone(390x844 아이폰 UA·터치) · galaxy(360x780 갤럭시 UA·터치) · desktop(1440x900)'), viewport: s('직접 지정 "너비x높이x배율[,mobile][,touch][,landscape]" 예 "390x844x3,mobile,touch" (device 보다 우선)'), userAgent: s('UA 직접 지정(device 의 UA 보다 우선)'), network: e(['Offline', 'Slow 3G', 'Fast 3G', 'Slow 4G', 'Fast 4G'], '인터넷 속도 흉내(안 주면 제한 없음)'), cpuThrottlingRate: n('CPU 느리게 배수(예 4 = 4배 느림, 1/안 주면 끔)'), colorScheme: e(['dark', 'light'], '다크/라이트 모드 흉내'), geolocation: s('위치 "위도,경도" 예 "37.5665,126.9780"'), reload: b('설정 뒤 새로고침(기본 false)') });
def('chrome_lighthouse', '라이트하우스 점수(성능·접근성·모범사례·SEO) + 낮은 항목·핵심 지표(LCP·TBT·CLS 등). 자체 조종기 프로필(u0~u9)에서만 — 그 프로필 로그인·쿠키 그대로, 저장소 안 지움. 보고서 HTML·JSON 은 ~/Downloads 에 저장. 1~2분 걸림.', { ...BR, ...TAB, url: s('검사할 주소(비우면 작업 탭 주소)'), device: e(['mobile', 'desktop'], '모바일(기본, 느린 4G·CPU 4배 흉내) / 데스크톱'), categories: s('쉼표로: performance,accessibility,best-practices,seo (기본 전부)'), outputDir: s('보고서 저장 폴더(기본 ~/Downloads)') });

def('desktop_list', '이 맥의 상태. computer 를 주면 그 컴퓨터에 열린 앱 목록.', { ...COMP });
def('desktop_app', '앱 켜기(launch — 맨 앞으로 안 가져옴)·끄기(close)·앞으로(focus)·창 목록(windows).', { action: e(['launch', 'close', 'focus', 'windows'], '할 일'), ...APP, ...COMP, title: s('focus: 창 제목'), ...WID }, ['action', 'app']);
def('desktop_snapshot', '앱 창을 요소 트리로 읽는다(각 요소 ref @s…:e…). 기본 interactive_only·compact.', { ...APP, compact: b('짧게(기본 true)'), ...COMP, interactive_only: b('조작 요소만(기본 true)'), max_depth: int('최대 깊이', { minimum: 1, maximum: 50 }), root: s('이 ref 아래만'), skeleton: b('큰 창 개요만'), surface: e(['window', 'focused', 'menu', 'menubar', 'sheet', 'popover', 'alert', 'toolbar'], '읽을 부분(기본 창)'), ...WID }, ['app']);
def('desktop_find', '역할·이름·글·값으로 요소를 찾아 ref 를 받는다.', { ...APP, ...COMP, description: s('접근성 설명'), exact: b('정확히 일치'), first: b('첫 번째만'), last: b('마지막만'), limit: int('최대 개수', { minimum: 1, maximum: 200 }), name: s('이름'), nth: int('n번째(0부터)', { minimum: 0 }), role: s('button, textfield, checkbox, menuitem …'), root: s('이 ref 아래만'), text: s('글'), value: s('값'), ...WID }, ['app']);
def('desktop_get', '요소 하나 읽기 — 속성(text·value·title·bounds·role·states) 또는 상태 참/거짓.', { ...COMP, property: e(['text', 'value', 'title', 'bounds', 'role', 'states'], '속성(기본 text)'), ref: s('ref (@s…:e…)'), state: e(['visible', 'enabled', 'checked', 'focused', 'expanded', 'selected'], '상태 질문') }, ['ref']);
def('desktop_act', '요소에 동작 하나: click, double_click, type, set_value, clear, focus, select, toggle, check, uncheck, expand, collapse, scroll, scroll_to, press(키 조합, app 필요). 동작 뒤 desktop_get 으로 확인.', { action: e(['click', 'double_click', 'type', 'set_value', 'clear', 'focus', 'select', 'toggle', 'check', 'uncheck', 'expand', 'collapse', 'scroll', 'scroll_to', 'press'], '동작'), amount: int('scroll 칸 수', { minimum: 1, maximum: 50 }), app: s('press·키보드 스크롤 받을 앱'), combo: s('press: cmd+s 같은 조합'), ...COMP, direction: e(['up', 'down', 'left', 'right'], 'scroll 방향'), ref: s('ref'), text: s('type 글'), value: s('set_value·select 값') }, ['action']);
def('desktop_wait', '요소 조건(ref+predicate)·글 나타남·시간(ms)을 기다린다. 최대 45초.', { ...APP, ...COMP, ms: int('그냥 기다릴 ms', { minimum: 0 }), predicate: e(['exists', 'enabled', 'visible', 'actionable', 'value'], 'ref 조건'), ref: s('ref'), text: s('나타날 글'), timeout: int('제한 ms', { minimum: 0 }), value: s('predicate=value 일 때 값') });
def('desktop_screenshot', '앱 창 사진(화면 기록 권한 필요).', { ...APP, ...COMP, ...WID }, ['app']);

export const TOOLS = T;
