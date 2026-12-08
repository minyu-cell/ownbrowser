#!/bin/zsh
setopt NO_BG_NICE
NAME=${1:-u0}; MODE=${2:-}
case $NAME in u[0-9]) PORT=$((9500 + ${NAME#u}));; *) echo "프로필 이름은 u0~u9" >&2; exit 2;; esac
ROOT=${0:A:h}
P="$HOME/Library/Application Support/ownbrowser/$NAME"; mkdir -p "$P" "$ROOT/logs"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || { echo "크롬이 없음: $CHROME" >&2; exit 1; }
URL="http://127.0.0.1:$PORT"
V=$(curl -s -m 2 $URL/json/version)
if [ -n "$V" ]; then
  pid=$(lsof -nP -iTCP:$PORT -sTCP:LISTEN -t 2>/dev/null | head -1)
  [ -n "$pid" ] && ps -o command= -p $pid | grep -qF -- "--user-data-dir=$P" && { echo $URL; exit 0; }
  echo "포트 $PORT 를 다른 프로그램이 씀 — 중단" >&2; exit 1
fi
running() { ps -axo command= | grep -F -- "--user-data-dir=$P --remote-debugging-port=$PORT" | grep -v -e '--type=' -e 'grep ' | grep -q . }
if running; then
  for i in {1..45}; do
    curl -s -m 2 $URL/json/version >/dev/null && { echo $URL; exit 0; }
    running || break
    sleep 1
  done
  running && { echo "$NAME 크롬은 떠 있는데 응답이 없음(기기 부하) — 겹쳐 켜지 않음" >&2; exit 1; }
fi
MAJ=$("$CHROME" --version | grep -oE '[0-9]+' | head -1)
UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$MAJ.0.0.0 Safari/537.36"
ARGS=(--user-data-dir="$P" --remote-debugging-port=$PORT --remote-debugging-address=127.0.0.1
  --no-first-run --no-default-browser-check --disable-blink-features=AutomationControlled
  --disable-features=Translate --window-size=1440,900 --restore-last-session --hide-crash-restore-bubble)
[ "$MODE" = "--headed" ] || ARGS+=(--headless=new --user-agent="$UA" --disable-backgrounding-occluded-windows)
[ -f "$ROOT/.mock_keychain" ] && ARGS+=(--use-mock-keychain)
[ -n "$OB_EXTRA_ARGS" ] && ARGS+=(${=OB_EXTRA_ARGS})
nohup /usr/bin/perl -MPOSIX -e 'POSIX::setsid(); exec { $ARGV[0] } @ARGV or die "exec: $!"' "$CHROME" $ARGS about:blank > "$ROOT/logs/chrome-$NAME.log" 2>&1 &
disown
for i in {1..30}; do curl -s -m 1 $URL/json/version >/dev/null && { echo $URL; exit 0; }; sleep 0.5; done
echo "크롬 시작 실패 — $ROOT/logs/chrome-$NAME.log 확인" >&2; exit 1
