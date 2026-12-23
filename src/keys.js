/* 공통 단축키 1.0 — 원본은 C:\Users\lch80\Documents\Codex\shared-memory\app-keys\keys.js
 * 고칠 때는 원본을 고치고 sync.mjs로 각 앱의 사본을 맞춘다.
 *
 *   F1        이 화면의 단축키 목록
 *   F2        보이는 버튼·링크·입력 칸마다 글자표를 붙인다. 글자를 치면 누르거나 커서를 넣는다. Esc 취소
 *             삭제·보내기·등록·결제·확인처럼 되돌리기 어려울 수 있는 버튼(노란 글자표)은 고르기만 한다. Enter를 쳐야 눌린다
 *   F3        검색 칸으로
 *   Alt+1~9   메뉴의 첫째~아홉째 (Alt+0은 열째)
 *
 * 앱에 이미 있는 단축키가 먼저다. 앱이 처리한(preventDefault) 키는 건드리지 않는다.
 * 앱마다 다른 것은 window.appKeys에 적는다: { menu: '메뉴 단추의 선택자', search: '검색 칸의 선택자', more: [['Ctrl+K', '표결']] }
 */
(() => {
  if (typeof window === 'undefined' || window.__appKeys) return;
  const LETTERS = 'FJDKSLAGHEIRUWOVNCMTYPBX';
  const CLICKABLE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,label[for],[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],'
    + '[role=switch],[role=menuitem],[role=menuitemradio],[role=option],[contenteditable=""],[contenteditable=true],[tabindex]:not([tabindex="-1"])';
  const NOT_TEXT = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'];
  const RISKY = /삭제|제거|지우|버리|비우|초기화|재설정|폐기|덮어|되돌리|보내|발송|전송|제출|전달|올리기|업로드|게시|발행|배포|공유|등록|탈퇴|해지|로그아웃|주문|결제|구매|매수|매도|청산|송금|이체|허용|승인|동의|\b(?:delete|remove|discard|clear|reset|send|submit|publish|share|upload|post|pay|buy|sell|order|sign ?out|log ?out|allow|approve)\b/i;
  const VAGUE = /^(?:확인|예|네|계속|진행|ok|okay|yes|continue|proceed|confirm)$/i;
  const config = () => window.appKeys || {};
  let layer = null; // { host, close, hints, typed }

  const isText = el => el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
    || (el.tagName === 'INPUT' && !NOT_TEXT.includes(el.type));
  const off = el => el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('[inert]');

  /** 화면에 보이고, 다른 창이나 대화상자에 가리지 않은 자리. 없으면 null. */
  function place(el) {
    const view = el.ownerDocument.defaultView;
    for (const r of el.getClientRects()) {
      const left = Math.max(r.left, 0), top = Math.max(r.top, 0);
      const right = Math.min(r.right, view.innerWidth), bottom = Math.min(r.bottom, view.innerHeight);
      if (right - left < 4 || bottom - top < 4) continue;
      for (const [x, y] of [[(left + right) / 2, (top + bottom) / 2], [left + 3, top + 3], [right - 3, bottom - 3]]) {
        const hit = el.ownerDocument.elementFromPoint(x, y);
        if (hit && (hit === el || el.contains(hit) || hit.contains(el) && hit.closest(CLICKABLE) === el.closest(CLICKABLE))) return { left, top };
      }
    }
    return null;
  }

  /** 문서와, 읽을 수 있는 안쪽 문서(iframe)들. */
  function documents(doc = document, x = 0, y = 0, frameHere = null) {
    const out = [{ doc, x, y, frameHere }];
    for (const frame of doc.querySelectorAll('iframe')) {
      try {
        const r = frame.getBoundingClientRect();
        if (frame.contentDocument && r.width && r.height) out.push(...documents(frame.contentDocument, x + r.left, y + r.top,
          at => doc.elementFromPoint(r.left + frame.clientLeft + at.left + 2, r.top + frame.clientTop + at.top + 2) === frame));
      } catch { /* 다른 출처의 문서는 볼 수 없다 */ }
    }
    return out;
  }

  function nameOf(el) {
    const label = el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.innerText || el.getAttribute('placeholder')
      || el.title || el.querySelector?.('img[alt]')?.alt || el.value || '';
    return String(label).replace(/\s+/g, ' ').trim().slice(0, 60);
  }

  /** 글자 하나 잘못 쳐서 일어나면 안 되는 버튼인가. 이름이 없으면 무엇인지 모르므로 그렇다고 본다. */
  function risky(el) {
    if (isText(el) || el.matches('a[href],summary,label,input[type=checkbox],input[type=radio]')) return false;
    const name = nameOf(el);
    return !name || RISKY.test(name) || VAGUE.test(name.replace(/[\s.!?]+/g, ''));
  }

  function targets() {
    const found = [], seen = new Set();
    for (const { doc, x, y, frameHere } of documents()) {
      for (let el of doc.querySelectorAll(CLICKABLE)) {
        if (el.tagName === 'LABEL' && el.control && place(el.control)) continue; // 칸이 보이면 이름표에는 붙이지 않는다
        let at = place(el);
        if (!at && el.tagName === 'INPUT' && el.labels?.[0]) at = place(el = el.labels[0]); // 숨긴 체크 칸은 이름표를 누른다
        if (at && frameHere && !frameHere(at)) at = null; // 안쪽 문서째 가려졌다
        if (!at || off(el) || seen.has(el) || (el.control && off(el.control))) continue;
        seen.add(el);
        found.push({ el, left: at.left + x, top: at.top + y });
      }
    }
    return found;
  }

  /** 서로 앞부분이 겹치지 않는 글자표. 적으면 한 글자, 많으면 두세 글자. */
  function codes(count) {
    let size = 1;
    while (LETTERS.length ** size < count) size += 1;
    return Array.from({ length: count }, (_, i) => {
      let code = '';
      for (let n = i, k = 0; k < size; k += 1, n = Math.floor(n / LETTERS.length)) code = LETTERS[n % LETTERS.length] + code;
      return code;
    });
  }

  function open(kind) {
    close();
    const host = document.createElement('div');
    host.dataset.appKeys = kind;
    const root = host.attachShadow({ mode: 'open' });
    const css = new CSSStyleSheet(); // <style>은 보안 설정(CSP)이 엄격한 앱에서 막힌다
    css.replaceSync(`
      :host { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; font: 600 12px/1.35 "Segoe UI", "Malgun Gothic", sans-serif; }
      .tag { position: absolute; padding: 1px 5px; border-radius: 4px; background: #1d2b33; color: #fff; box-shadow: 0 0 0 1px #fff, 0 1px 4px #0006; letter-spacing: .04em; }
      .tag.risky { background: #ffd166; color: #1d2b33; box-shadow: 0 0 0 1px #1d2b33, 0 1px 4px #0006; }
      .tag.no { display: none; }
      .tag i { font-style: normal; opacity: .45; }
      .box { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(460px, 88vw); max-height: 82vh; overflow: auto; box-sizing: border-box;
        padding: 18px 20px; border-radius: 10px; background: #fff; color: #1d2b33; box-shadow: 0 0 0 1px #0002, 0 12px 40px #0005; pointer-events: auto; font-weight: 400; font-size: 14px; }
      h2 { margin: 0 0 10px; font-size: 16px; }
      dl { display: grid; grid-template-columns: max-content 1fr; gap: 7px 16px; margin: 0; }
      dt { font-weight: 600; } dd { margin: 0; }
      p { margin: 12px 0 0; color: #52636d; font-size: 13px; }`);
    root.adoptedStyleSheets = [css];
    (document.querySelector('dialog:modal') || document.body).append(host); // 열린 dialog 밖에 두면 그 뒤에 가린다
    layer = { host, root, kind, hints: [], typed: '' };
    return root;
  }

  function close() {
    layer?.host.remove();
    layer = null;
  }

  function showHints() {
    const list = targets();
    if (!list.length) return;
    const root = open('hints');
    const names = codes(list.length);
    list.forEach((t, i) => {
      const tag = document.createElement('div');
      tag.className = risky(t.el) ? 'tag risky' : 'tag';
      tag.textContent = names[i];
      tag.setAttribute('role', 'note');
      tag.setAttribute('aria-label', `${names[i]} ${nameOf(t.el)}`); // 화면을 이름으로 읽는 프로그램도 글자표를 안다
      tag.style.left = `${Math.max(Math.min(t.left, window.innerWidth - 34), 0)}px`;
      tag.style.top = `${Math.max(t.top - 5, 0)}px`;
      root.append(tag);
      layer.hints.push({ ...t, code: names[i], tag });
    });
  }

  function type(letter) {
    const typed = layer.typed + letter;
    const left = layer.hints.filter(h => h.code.startsWith(typed));
    if (!left.length) return;
    if (left.length === 1 && left[0].code === typed) {
      close();
      if (risky(left[0].el)) left[0].el.focus(); else press(left[0].el);
      return;
    }
    narrow(typed);
  }

  function narrow(typed) {
    layer.typed = typed;
    for (const h of layer.hints) {
      h.tag.classList.toggle('no', !h.code.startsWith(typed));
      const done = document.createElement('i');
      done.textContent = typed;
      h.tag.replaceChildren(done, h.code.slice(typed.length));
    }
  }

  function press(el) {
    if (!el.isConnected || off(el)) return;
    el.focus?.();
    if (isText(el)) {
      if (el.tagName === 'SELECT') try { el.showPicker(); } catch { /* 고르는 창을 못 열면 화살표로 고른다 */ }
      return;
    }
    el.click();
  }

  function menu() {
    const visible = el => el.getClientRects().length > 0 && !off(el);
    if (config().menu) return [...document.querySelectorAll(config().menu)].filter(visible);
    for (const nav of document.querySelectorAll('nav')) {
      const items = [...nav.querySelectorAll('button,a[href],[role=tab]')].filter(visible);
      if (items.length > 1) return items;
    }
    return [];
  }

  const search = () => [...document.querySelectorAll(config().search || 'input[type=search],[role=searchbox],input[placeholder*="검색"],input[placeholder*="찾"]')]
    .find(el => !off(el) && place(el));

  function showHelp() {
    const items = menu(), root = open('help');
    const box = document.createElement('div');
    box.className = 'box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', '단축키');
    const title = document.createElement('h2');
    title.textContent = '단축키';
    const rows = document.createElement('dl');
    const all = [['F2', '모든 버튼에 글자표 붙이기. 글자를 치면 눌린다. 노란 것은 골라지고, Enter를 치면 눌린다'], ...(search() ? [['F3', '검색 칸으로']] : []),
      ...items.slice(0, 10).map((el, i) => [`Alt+${(i + 1) % 10}`, nameOf(el)]), ...(config().more || []),
      ['Tab · Enter', '다음 버튼으로 · 누르기'], ['Esc', '닫기']];
    for (const [key, what] of all) {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = key;
      dd.textContent = what;
      rows.append(dt, dd);
    }
    const note = document.createElement('p');
    note.textContent = '한글 입력 상태에서도 그대로 쓴다. 아무 키나 누르면 닫힌다.';
    box.append(title, rows, note);
    root.append(box);
  }

  const swallow = event => { event.preventDefault(); event.stopImmediatePropagation(); };

  /** 글자표나 목록이 떠 있을 때는 앱보다 먼저 받는다. 글자가 앱의 입력 칸에 들어가지 않게 한다. */
  function first(event) {
    if (!layer || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    swallow(event);
    if (layer.kind === 'help' || event.key === 'Escape' || event.code === 'F2') return close();
    if (event.code === 'Backspace') return narrow(layer.typed.slice(0, -1));
    const letter = /^Key([A-Z])$/.exec(event.code || '')?.[1]; // 한글 상태에서는 key가 'ㄹ'이므로 자판의 자리로 본다
    if (letter && !event.ctrlKey && !event.altKey && !event.metaKey) type(letter);
  }

  /** 앱이 먼저 처리할 기회를 준 뒤에 받는다. */
  function last(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
    if (event.altKey) {
      const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code || '')?.[1];
      if (digit) setTimeout(() => { // 나중에 등록된 앱의 단축키가 이 키를 썼으면 물러난다
        if (event.defaultPrevented) return;
        const el = menu()[(Number(digit) + 9) % 10];
        el?.scrollIntoView({ block: 'nearest' });
        if (el && place(el)) press(el); // 대화상자에 가렸으면 누르지 않는다
      });
      return;
    }
    if (event.code === 'F1') { event.preventDefault(); showHelp(); }
    if (event.code === 'F2') { event.preventDefault(); showHints(); }
    if (event.code === 'F3') {
      const el = search();
      if (el) { event.preventDefault(); el.focus(); el.select?.(); }
    }
  }

  const listening = new WeakSet();
  /** 새로 열린 안쪽 문서에서도 듣고, 메뉴의 단축키를 접근성 정보로 알린다. */
  function refresh() {
    for (const { doc } of documents()) {
      const view = doc.defaultView;
      if (!view || listening.has(doc)) continue;
      listening.add(doc);
      view.addEventListener('keydown', first, true);
      view.addEventListener('keydown', last);
      view.addEventListener('mousedown', close, true);
      view.addEventListener('scroll', () => layer?.kind === 'hints' && close(), true);
      view.addEventListener('resize', close);
    }
    menu().slice(0, 10).forEach((el, i) => {
      if (!el.hasAttribute('aria-keyshortcuts')) el.setAttribute('aria-keyshortcuts', `Alt+${(i + 1) % 10}`);
    });
  }

  function start() {
    let timer = 0;
    const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 400); };
    refresh();
    window.addEventListener('load', later, true); // iframe의 load도 여기로 온다
    window.addEventListener('click', later, true);
    window.addEventListener('keyup', later, true);
    setTimeout(refresh, 1500);
    setTimeout(refresh, 5000);
  }
  window.__appKeys = { version: '1.0', targets, menu };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
