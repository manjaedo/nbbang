(() => {
  'use strict';

  const STORAGE_KEY = 'sul_nbbang_v1';

  // ===== Helpers =====
  const todayISO = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const uid = () => Math.random().toString(36).slice(2, 9);

  const fmtWon = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
  const fmtNum = (n) => Math.round(n).toLocaleString('ko-KR');

  const parseMoney = (val) => {
    const cleaned = String(val ?? '').replace(/[^\d]/g, '');
    if (!cleaned) return 0;
    const n = parseInt(cleaned, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const parseWeight = (val) => {
    const n = parseFloat(String(val ?? '').replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const escapeHtml = (str) =>
    String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  // ===== Default Sample Data =====
  function createSampleState() {
    return {
      title: '금요일 한잔 모임',
      date: todayISO(),
      unit: 1,
      rounding: 'round',
      people: [
        {
          id: uid(),
          name: '준수',
          weight: 1,
          items: [{ id: uid(), memo: '1차 고깃집', amount: 150000, personal: 0 }],
        },
        {
          id: uid(),
          name: '경모',
          weight: 1,
          items: [{ id: uid(), memo: '2차 맥주', amount: 60000, personal: 0 }],
        },
        {
          id: uid(),
          name: '정욱',
          weight: 0.5,
          items: [{ id: uid(), memo: '편의점 숙취해소', amount: 20000, personal: 5000 }],
        },
      ],
    };
  }

  function createEmptyState() {
    return {
      title: '모임 정산',
      date: todayISO(),
      unit: 1,
      rounding: 'round',
      people: [
        { id: uid(), name: '참가자 1', weight: 1, items: [{ id: uid(), memo: '', amount: 0, personal: 0 }] },
        { id: uid(), name: '참가자 2', weight: 1, items: [{ id: uid(), memo: '', amount: 0, personal: 0 }] },
      ],
    };
  }

  // ===== Compact Serialization & Zero-DB URL Codec =====
  function packState(s) {
    return {
      v: 1,
      t: s.title || '',
      d: s.date || todayISO(),
      u: Number(s.unit) || 1,
      r: s.rounding || 'round',
      p: (s.people || []).map((person) => [
        person.name || '',
        Number(person.weight) || 0,
        (person.items || []).map((it) => [
          it.memo || '',
          parseMoney(it.amount),
          parseMoney(it.personal),
        ]),
      ]),
    };
  }

  function unpackState(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.p)) {
      throw new Error('올바르지 않은 정산 데이터입니다.');
    }
    return {
      title: String(obj.t || '모임 정산').slice(0, 40),
      date: /^\d{4}-\d{2}-\d{2}$/.test(obj.d) ? obj.d : todayISO(),
      unit: [1, 10, 100, 1000].includes(Number(obj.u)) ? Number(obj.u) : 1,
      rounding: ['round', 'ceil', 'floor'].includes(obj.r) ? obj.r : 'round',
      people: obj.p.map((row) => ({
        id: uid(),
        name: String(row[0] ?? '').slice(0, 20),
        weight: parseWeight(row[1]),
        items: Array.isArray(row[2]) && row[2].length > 0
          ? row[2].map((it) => ({
              id: uid(),
              memo: String(it[0] ?? '').slice(0, 40),
              amount: parseMoney(it[1]),
              personal: parseMoney(it[2]),
            }))
          : [{ id: uid(), memo: '', amount: 0, personal: 0 }],
      })),
    };
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(str) {
    let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function compressBytes(rawBytes) {
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('deflate-raw');
        const writer = cs.writable.getWriter();
        writer.write(rawBytes);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        const compressed = new Uint8Array(buf);
        // prefix 0x01 = deflate-raw
        const out = new Uint8Array(compressed.length + 1);
        out[0] = 1;
        out.set(compressed, 1);
        return out;
      } catch (_) {
        // fallback below
      }
    }
    // prefix 0x00 = raw utf-8
    const out = new Uint8Array(rawBytes.length + 1);
    out[0] = 0;
    out.set(rawBytes, 1);
    return out;
  }

  async function decompressBytes(prefixedBytes) {
    if (!prefixedBytes || prefixedBytes.length < 2) throw new Error('데이터가 손상되었습니다.');
    const flag = prefixedBytes[0];
    const body = prefixedBytes.slice(1);
    if (flag === 0) return body;
    if (flag === 1 && typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(body);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new Error('이 브라우저에서는 압축된 링크를 풀 수 없습니다.');
  }

  async function encodePlainHash(s) {
    const json = JSON.stringify(packState(s));
    const raw = new TextEncoder().encode(json);
    const packed = await compressBytes(raw);
    return '#d=' + bytesToBase64Url(packed);
  }

  async function decodePlainHash(hashPayload) {
    const bytes = base64UrlToBytes(hashPayload);
    const raw = await decompressBytes(bytes);
    const json = new TextDecoder().decode(raw);
    return unpackState(JSON.parse(json));
  }

  // AES-256-GCM + PBKDF2-SHA256 Password Encryption
  async function deriveAesKey(password, salt) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encodeEncryptedHash(s, password) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('현재 환경(비보안 HTTP)에서는 암호화 기능을 사용할 수 없습니다. HTTPS 주소에서 이용해 주세요.');
    }
    const json = JSON.stringify(packState(s));
    const raw = new TextEncoder().encode(json);
    const packed = await compressBytes(raw);
    const salt = crypto.getRandomValues(new Uint8Array(12));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(password, salt);
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed);
    const cipher = new Uint8Array(cipherBuf);

    // [1 byte version=1][12 bytes salt][12 bytes iv][ciphertext]
    const out = new Uint8Array(1 + 12 + 12 + cipher.length);
    out[0] = 1;
    out.set(salt, 1);
    out.set(iv, 13);
    out.set(cipher, 25);
    return '#e=' + bytesToBase64Url(out);
  }

  async function decodeEncryptedHash(hashPayload, password) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('현재 환경에서는 암호 해제를 지원하지 않습니다.');
    }
    const bytes = base64UrlToBytes(hashPayload);
    if (bytes.length < 30 || bytes[0] !== 1) {
      throw new Error('올바르지 않은 암호화 링크입니다.');
    }
    const salt = bytes.slice(1, 13);
    const iv = bytes.slice(13, 25);
    const cipher = bytes.slice(25);
    const key = await deriveAesKey(password, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    const raw = await decompressBytes(new Uint8Array(plainBuf));
    const json = new TextDecoder().decode(raw);
    return unpackState(JSON.parse(json));
  }

  // ===== Settlement Calculation Engine =====
  function calculateSettlement(s) {
    const unit = Number(s.unit) || 1;
    const mode = s.rounding || 'round';

    const rows = (s.people || []).map((p, idx) => {
      const displayName = (p.name || '').trim() || `참가자 ${idx + 1}`;
      let grossPaid = 0;
      let personalTotal = 0;
      let netPaid = 0;
      const itemSummaries = [];

      (p.items || []).forEach((it) => {
        const amt = parseMoney(it.amount);
        const pers = parseMoney(it.personal);
        const effectivePers = Math.min(pers, amt);
        const net = Math.max(0, amt - effectivePers);

        grossPaid += amt;
        personalTotal += effectivePers;
        netPaid += net;

        if (amt > 0 || (it.memo || '').trim()) {
          itemSummaries.push({
            memo: (it.memo || '').trim() || '지출',
            amount: amt,
            personal: effectivePers,
            net,
          });
        }
      });

      return {
        id: p.id,
        name: displayName,
        weight: parseWeight(p.weight),
        grossPaid,
        personalTotal,
        netPaid,
        itemSummaries,
        ratio: 0,
        exactBurden: 0,
        burden: 0,
        diff: 0, // netPaid - burden (>0 receives, <0 sends)
      };
    });

    const totalGross = rows.reduce((a, r) => a + r.grossPaid, 0);
    const totalPersonal = rows.reduce((a, r) => a + r.personalTotal, 0);
    const totalShared = rows.reduce((a, r) => a + r.netPaid, 0);
    const totalWeight = rows.reduce((a, r) => a + r.weight, 0);

    if (totalWeight > 0 && totalShared > 0) {
      rows.forEach((r) => {
        r.ratio = r.weight / totalWeight;
        r.exactBurden = totalShared * r.ratio;
      });

      // If rounding mode is 'round' and totalShared is divisible by unit,
      // apply Largest Remainder Method so burdens ALWAYS sum to totalShared!
      if (mode === 'round' && totalShared % unit === 0) {
        const totalUnits = Math.round(totalShared / unit);
        const floors = rows.map((r) => {
          const exactU = r.exactBurden / unit;
          const fl = Math.floor(exactU);
          return { row: r, fl, rem: exactU - fl };
        });
        let remainderUnits = totalUnits - floors.reduce((a, x) => a + x.fl, 0);
        const sorted = [...floors].sort((a, b) => b.rem - a.rem);
        for (let i = 0; i < sorted.length && remainderUnits > 0; i++) {
          if (sorted[i].row.weight > 0) {
            sorted[i].fl += 1;
            remainderUnits -= 1;
          }
        }
        floors.forEach((x) => {
          x.row.burden = x.fl * unit;
        });
      } else {
        const fn = mode === 'ceil' ? Math.ceil : mode === 'floor' ? Math.floor : Math.round;
        rows.forEach((r) => {
          r.burden = fn(r.exactBurden / unit) * unit;
        });
      }
    }

    rows.forEach((r) => {
      r.diff = r.netPaid - r.burden;
    });

    const totalBurden = rows.reduce((a, r) => a + r.burden, 0);
    const roundingGap = totalBurden - totalShared;

    // Minimum cash-flow greedy transfer matching
    const creditors = rows
      .filter((r) => r.diff > 0)
      .map((r) => ({ name: r.name, amount: r.diff }))
      .sort((a, b) => b.amount - a.amount);

    const debtors = rows
      .filter((r) => r.diff < 0)
      .map((r) => ({ name: r.name, amount: -r.diff }))
      .sort((a, b) => b.amount - a.amount);

    const totalToSend = debtors.reduce((a, d) => a + d.amount, 0);
    const totalToReceive = creditors.reduce((a, c) => a + c.amount, 0);

    const transfers = [];
    let ci = 0;
    let di = 0;
    const cCopy = creditors.map((c) => ({ ...c }));
    const dCopy = debtors.map((d) => ({ ...d }));

    while (di < dCopy.length && ci < cCopy.length) {
      const d = dCopy[di];
      const c = cCopy[ci];
      const amt = Math.min(d.amount, c.amount);
      if (amt > 0) {
        transfers.push({ from: d.name, to: c.name, amount: amt });
      }
      d.amount -= amt;
      c.amount -= amt;
      if (d.amount <= 0) di++;
      if (c.amount <= 0) ci++;
    }

    const totalTransferred = transfers.reduce((a, t) => a + t.amount, 0);

    // Post-transfer actual burden check
    const sentMap = new Map();
    const recvMap = new Map();
    transfers.forEach((t) => {
      sentMap.set(t.from, (sentMap.get(t.from) || 0) + t.amount);
      recvMap.set(t.to, (recvMap.get(t.to) || 0) + t.amount);
    });
    const postTransferTotal = rows.reduce(
      (a, r) => a + (r.netPaid + (sentMap.get(r.name) || 0) - (recvMap.get(r.name) || 0)),
      0
    );

    const check1Ok = totalShared === totalBurden;
    const check2Ok = totalToSend === totalToReceive && totalTransferred === totalToSend;
    const check3Ok = postTransferTotal === totalShared;

    return {
      rows,
      totalGross,
      totalPersonal,
      totalShared,
      totalWeight,
      totalBurden,
      roundingGap,
      transfers,
      totalToSend,
      totalToReceive,
      totalTransferred,
      postTransferTotal,
      check1Ok,
      check2Ok,
      check3Ok,
      allVerified: check1Ok && check2Ok && check3Ok,
    };
  }

  // ===== State & DOM Refs =====
  let state = createSampleState();
  let pendingEncryptedHash = '';
  let lastPlainShareUrl = '';
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  const els = {
    meetingTitle: $('meetingTitle'),
    meetingDate: $('meetingDate'),
    newPersonName: $('newPersonName'),
    addPersonForm: $('addPersonForm'),
    peopleList: $('peopleList'),
    memberCountLabel: $('memberCountLabel'),
    roundingUnit: $('roundingUnit'),
    roundingMode: $('roundingMode'),
    heroTitle: $('heroTitle'),
    heroTotal: $('heroTotal'),
    heroPersonalNote: $('heroPersonalNote'),
    heroVerifyBadge: $('heroVerifyBadge'),
    heroVerifyText: $('heroVerifyText'),
    heroMeta: $('heroMeta'),
    bottomTotalAmount: $('bottomTotalAmount'),
    resultTableBody: $('resultTableBody'),
    resultTableFoot: $('resultTableFoot'),
    transfersList: $('transfersList'),
    transferCountBadge: $('transferCountBadge'),
    verifyStack: $('verifyStack'),
    kakaoPreview: $('kakaoPreview'),
    chkIncludeLink: $('chkIncludeLink'),
    saveIndicator: $('saveIndicator'),
    sharedBanner: $('sharedBanner'),
    sharedBannerIcon: $('sharedBannerIcon'),
    sharedBannerMsg: $('sharedBannerMsg'),
    encryptModal: $('encryptModal'),
    encryptForm: $('encryptForm'),
    sharePassword: $('sharePassword'),
    chkShowEncryptPw: $('chkShowEncryptPw'),
    encryptError: $('encryptError'),
    decryptModal: $('decryptModal'),
    decryptForm: $('decryptForm'),
    unlockPassword: $('unlockPassword'),
    chkShowDecryptPw: $('chkShowDecryptPw'),
    decryptError: $('decryptError'),
    toast: $('toast'),
  };

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2400);
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(packState(state)));
      els.saveIndicator.textContent = '자동 저장됨';
    } catch (_) {
      els.saveIndicator.textContent = '';
    }
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return unpackState(JSON.parse(raw));
    } catch (_) {
      return null;
    }
  }

  function getBaseUrl() {
    return `${location.origin}${location.pathname}`;
  }

  // ===== Render People Input Cards =====
  function renderPeople() {
    els.memberCountLabel.textContent = `(${state.people.length}명)`;

    if (state.people.length === 0) {
      els.peopleList.innerHTML =
        '<div class="empty-state">참가자를 추가해 정산을 시작해 보세요.</div>';
      return;
    }

    const html = state.people
      .map((person, pIdx) => {
        const netSum = person.items.reduce(
          (acc, it) => acc + Math.max(0, parseMoney(it.amount) - Math.min(parseMoney(it.personal), parseMoney(it.amount))),
          0
        );
        const persSum = person.items.reduce(
          (acc, it) => acc + Math.min(parseMoney(it.personal), parseMoney(it.amount)),
          0
        );
        const w = parseWeight(person.weight);
        const pName = (person.name || '').trim() || `참가자 ${pIdx + 1}`;

        const itemsHtml = person.items
          .map((item) => {
            const amt = parseMoney(item.amount);
            const pers = parseMoney(item.personal);
            const over = pers > amt && amt > 0;
            const net = Math.max(0, amt - Math.min(pers, amt));
            const hintHtml =
              pers > 0
                ? `<div class="expense-net-hint ${over ? 'is-error' : ''}">
                    <span>${over ? '사비가 결제액보다 큽니다 (0원 반영)' : `정산 반영액 (${fmtNum(amt)} - 사비 ${fmtNum(pers)})`}</span>
                    <strong>${fmtWon(net)}</strong>
                  </div>`
                : '';

            return `
              <div class="expense-item" data-item-id="${item.id}">
                <div class="expense-top-row">
                  <input
                    type="text"
                    class="expense-memo"
                    data-action="memo"
                    value="${escapeHtml(item.memo)}"
                    placeholder="지출 내역 (예: 1차 고깃집, 장보기)"
                    maxlength="40"
                  />
                  <button type="button" class="btn-remove-item" data-action="remove-item" aria-label="항목 삭제" title="항목 삭제">×</button>
                </div>
                <div class="expense-money-grid">
                  <div class="money-field">
                    <span class="money-prefix">결제</span>
                    <input
                      type="text"
                      inputmode="numeric"
                      class="money-input"
                      data-action="amount"
                      value="${amt > 0 ? amt : ''}"
                      placeholder="0"
                    />
                    <span class="money-suffix">원</span>
                  </div>
                  <div class="money-field is-personal">
                    <span class="money-prefix">사비</span>
                    <input
                      type="text"
                      inputmode="numeric"
                      class="money-input"
                      data-action="personal"
                      value="${pers > 0 ? pers : ''}"
                      placeholder="0"
                    />
                    <span class="money-suffix">원</span>
                  </div>
                </div>
                ${hintHtml}
              </div>
            `;
          })
          .join('');

        return `
          <article class="person-card" data-person-id="${person.id}">
            <div class="person-top">
              <input
                type="text"
                class="person-name-input"
                data-action="person-name"
                value="${escapeHtml(person.name)}"
                placeholder="이름"
                maxlength="20"
              />
              <div class="person-summary-right">
                <div class="person-paid-wrap">
                  <div class="person-paid-total">지불 합계 <strong>${fmtWon(netSum)}</strong></div>
                  ${persSum > 0 ? `<span class="person-personal-tag">사비 -${fmtWon(persSum)} 제외</span>` : ''}
                </div>
                <button type="button" class="btn-trash" data-action="remove-person" aria-label="${escapeHtml(pName)} 삭제" title="참가자 삭제">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6" />
                    <path d="M14 11v6" />
                    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                  </svg>
                </button>
              </div>
            </div>

            <div class="weight-row">
              <span class="weight-label">엔빵기준</span>
              <div class="weight-controls">
                <div class="weight-presets" role="group" aria-label="엔빵 기준 빠른 선택">
                  <button type="button" class="weight-btn ${w === 1 ? 'active' : ''}" data-action="weight-preset" data-val="1">1</button>
                  <button type="button" class="weight-btn ${w === 0.5 ? 'active' : ''}" data-action="weight-preset" data-val="0.5">0.5</button>
                  <button type="button" class="weight-btn ${w === 0 ? 'active' : ''}" data-action="weight-preset" data-val="0">0</button>
                </div>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="99"
                  class="weight-custom"
                  data-action="weight-custom"
                  value="${w}"
                  aria-label="엔빵 비율 직접 입력"
                />
              </div>
            </div>

            <div class="items-list">${itemsHtml}</div>

            <button type="button" class="btn-add-item" data-action="add-item">+ ${escapeHtml(pName)} 지불 내역 추가</button>
          </article>
        `;
      })
      .join('');

    els.peopleList.innerHTML = html;
  }

  // ===== KakaoTalk Text Builder =====
  function buildKakaoText(calc, shareUrl) {
    const title = (state.title || '').trim() || '모임';
    const dateStr = state.date || todayISO();
    const lines = [];

    lines.push(`[${title}] 정산 안내 (${dateStr})`);
    lines.push('');
    lines.push(`• 총 지출: ${fmtWon(calc.totalShared)} (${calc.rows.length}명 / 비율 합 ${Number(calc.totalWeight.toFixed(2))})`);
    if (calc.totalPersonal > 0) {
      lines.push(`  (총 결제 ${fmtWon(calc.totalGross)} - 사비 제외 ${fmtWon(calc.totalPersonal)})`);
    }

    lines.push('');
    lines.push('■ 지불 내역');
    calc.rows.forEach((r) => {
      if (r.itemSummaries.length === 0) {
        lines.push(`- ${r.name}: 0원`);
      } else {
        const detail = r.itemSummaries
          .map((it) =>
            it.personal > 0
              ? `${it.memo} ${fmtNum(it.amount)}원(사비 -${fmtNum(it.personal)}원)`
              : `${it.memo} ${fmtWon(it.amount)}`
          )
          .join(', ');
        lines.push(`- ${r.name}: ${fmtWon(r.netPaid)} (${detail})`);
      }
    });

    lines.push('');
    lines.push('■ 개인별 부담금 (엔빵비율)');
    calc.rows.forEach((r) => {
      const pct = calc.totalWeight > 0 ? (r.ratio * 100).toFixed(1) : '0.0';
      lines.push(`- ${r.name} (${r.weight} / ${pct}%): ${fmtWon(r.burden)}`);
    });

    lines.push('');
    lines.push('■ 이체 안내');
    if (calc.transfers.length === 0) {
      lines.push('- 이체할 내역이 없습니다.');
    } else {
      calc.transfers.forEach((t) => {
        lines.push(`- ${t.from} → ${t.to}: ${fmtWon(t.amount)}`);
      });
    }

    if (calc.allVerified) {
      lines.push(`✓ 합산 검증 완료: 이체 후 총 실부담 ${fmtWon(calc.postTransferTotal)} (일치 ✓)`);
    } else {
      lines.push(`※ 정산 단위 반올림 차액: ${calc.roundingGap > 0 ? '+' : ''}${fmtWon(calc.roundingGap)}`);
    }

    if (els.chkIncludeLink.checked && shareUrl) {
      lines.push('');
      lines.push(`🔗 정산표 보기/수정: ${shareUrl}`);
    }

    return lines.join('\n');
  }

  // ===== Render Calculation Results Only (fast, preserves focus!) =====
  let renderSeq = 0;

  async function renderResults() {
    const seq = ++renderSeq;
    const calc = calculateSettlement(state);
    const title = (state.title || '').trim() || '모임';

    // Hero
    els.heroTitle.textContent = `${title} 총 지출`;
    els.heroTotal.textContent = fmtWon(calc.totalShared);
    els.bottomTotalAmount.textContent = fmtWon(calc.totalShared);

    if (calc.totalPersonal > 0) {
      els.heroPersonalNote.textContent = `총 결제 ${fmtWon(calc.totalGross)} · 사비 제외 -${fmtWon(calc.totalPersonal)}`;
      els.heroPersonalNote.classList.remove('hidden');
    } else {
      els.heroPersonalNote.classList.add('hidden');
    }

    els.heroMeta.textContent = `인원 ${calc.rows.length}명 · 총 비율 ${Number(calc.totalWeight.toFixed(2))} · 최소 송금 ${calc.transfers.length}회`;

    if (calc.allVerified) {
      els.heroVerifyBadge.className = 'verify-pill is-ok';
      els.heroVerifyText.textContent = '합산 검증 일치';
    } else {
      els.heroVerifyBadge.className = 'verify-pill is-warn';
      els.heroVerifyText.textContent = `단위 반올림 차액 ${calc.roundingGap > 0 ? '+' : ''}${fmtWon(calc.roundingGap)}`;
    }

    // Table Body
    els.resultTableBody.innerHTML = calc.rows
      .map((r) => {
        const memoHtml =
          r.itemSummaries.length === 0
            ? '<span class="memo-muted">-</span>'
            : r.itemSummaries
                .map((it) => {
                  const base = `${escapeHtml(it.memo)} <span class="memo-muted">(${fmtWon(it.amount)})</span>`;
                  const pers =
                    it.personal > 0
                      ? ` <span class="memo-personal">사비 -${fmtWon(it.personal)}</span>`
                      : '';
                  return `<div>${base}${pers}</div>`;
                })
                .join('');

        const pct = calc.totalWeight > 0 ? (r.ratio * 100).toFixed(1) : '0.0';
        const diffClass = r.diff > 0 ? 'diff-pos' : r.diff < 0 ? 'diff-neg' : 'diff-zero';
        const diffLabel =
          r.diff > 0
            ? `+${fmtWon(r.diff)} 받기`
            : r.diff < 0
            ? `-${fmtWon(-r.diff)} 보내기`
            : '0원';

        return `
          <tr>
            <td class="sticky-col">${escapeHtml(r.name)}</td>
            <td class="memo-cell">${memoHtml}</td>
            <td class="num">${fmtWon(r.netPaid)}</td>
            <td class="num">${r.weight} <span class="memo-muted">(${pct}%)</span></td>
            <td class="num"><strong>${fmtWon(r.burden)}</strong></td>
            <td class="num"><span class="${diffClass}">${diffLabel}</span></td>
          </tr>
        `;
      })
      .join('');

    const totalDiff = calc.totalShared - calc.totalBurden;
    els.resultTableFoot.innerHTML = `
      <tr>
        <td class="sticky-col">총액 / 합계</td>
        <td>전체 ${calc.rows.length}명 합산${calc.totalPersonal > 0 ? ` · 사비 -${fmtWon(calc.totalPersonal)}` : ''}</td>
        <td class="num">${fmtWon(calc.totalShared)}</td>
        <td class="num">${Number(calc.totalWeight.toFixed(2))} (100%)</td>
        <td class="num">${fmtWon(calc.totalBurden)}</td>
        <td class="num">${totalDiff === 0 ? '0원' : `${totalDiff > 0 ? '+' : ''}${fmtWon(totalDiff)}`}</td>
      </tr>
    `;

    // Transfers
    els.transferCountBadge.textContent = `${calc.transfers.length}건`;
    if (calc.transfers.length === 0) {
      els.transfersList.innerHTML = '<div class="transfer-empty">주고받을 금액이 없습니다.</div>';
    } else {
      els.transfersList.innerHTML = calc.transfers
        .map(
          (t) => `
            <div class="transfer-row">
              <div class="transfer-people">
                <span>${escapeHtml(t.from)}</span>
                <span class="transfer-arrow">→</span>
                <span>${escapeHtml(t.to)}</span>
              </div>
              <span class="transfer-amount">${fmtWon(t.amount)}</span>
            </div>
          `
        )
        .join('');
    }

    // 3 Verification Badges
    const checkIcon = (ok) =>
      ok
        ? `<svg class="verify-check-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.2 11 14.7l4.8-5.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : `<svg class="verify-check-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12.5" stroke-linecap="round"/><circle cx="12" cy="16" r="1" fill="currentColor" stroke="none"/></svg>`;

    const checks = [
      {
        ok: calc.check1Ok,
        title: '1. 지불 총액 vs 정산 부담금 합계',
        detail: `${fmtWon(calc.totalShared)} = ${fmtWon(calc.totalBurden)} (${calc.check1Ok ? '일치' : `차액 ${calc.roundingGap > 0 ? '+' : ''}${fmtWon(calc.roundingGap)}`})`,
      },
      {
        ok: calc.check2Ok,
        title: '2. 보내는 돈 합계 vs 받는 돈 합계',
        detail: `${fmtWon(calc.totalToSend)} = ${fmtWon(calc.totalToReceive)} (${calc.check2Ok ? '일치' : `이체 합계 ${fmtWon(calc.totalTransferred)}`})`,
      },
      {
        ok: calc.check3Ok,
        title: '3. 이체 후 실부담 총합 검증',
        detail: `${fmtWon(calc.postTransferTotal)} = 총 지출 ${fmtWon(calc.totalShared)} (${calc.check3Ok ? '일치' : '단위 오차 발생'})`,
      },
    ];

    els.verifyStack.innerHTML = checks
      .map(
        (c) => `
          <div class="verify-item ${c.ok ? '' : 'is-warn'}">
            <div class="verify-item-text">
              <span class="verify-item-title">${c.title}</span>
              <span class="verify-item-detail">${c.detail}</span>
            </div>
            ${checkIcon(c.ok)}
          </div>
        `
      )
      .join('');

    // Build share link & Kakao preview asynchronously
    try {
      const hash = await encodePlainHash(state);
      if (seq !== renderSeq) return;
      lastPlainShareUrl = `${getBaseUrl()}${hash}`;
    } catch (_) {
      lastPlainShareUrl = getBaseUrl();
    }

    els.kakaoPreview.textContent = buildKakaoText(calc, lastPlainShareUrl);
  }

  function syncTopInputs() {
    els.meetingTitle.value = state.title;
    els.meetingDate.value = state.date;
    els.roundingUnit.value = String(state.unit);
    els.roundingMode.value = state.rounding;
  }

  function renderAll() {
    syncTopInputs();
    renderPeople();
    renderResults();
  }

  function updatePersonSummaryInDom(personId) {
    const person = state.people.find((p) => p.id === personId);
    const card = els.peopleList.querySelector(`[data-person-id="${personId}"]`);
    if (!person || !card) return;

    const netSum = person.items.reduce(
      (acc, it) => acc + Math.max(0, parseMoney(it.amount) - Math.min(parseMoney(it.personal), parseMoney(it.amount))),
      0
    );
    const persSum = person.items.reduce(
      (acc, it) => acc + Math.min(parseMoney(it.personal), parseMoney(it.amount)),
      0
    );
    const wrap = card.querySelector('.person-paid-wrap');
    if (wrap) {
      wrap.innerHTML = `
        <div class="person-paid-total">지불 합계 <strong>${fmtWon(netSum)}</strong></div>
        ${persSum > 0 ? `<span class="person-personal-tag">사비 -${fmtWon(persSum)} 제외</span>` : ''}
      `;
    }

    const pIdx = state.people.indexOf(person);
    const pName = (person.name || '').trim() || `참가자 ${pIdx + 1}`;
    const addBtn = card.querySelector('[data-action="add-item"]');
    if (addBtn) addBtn.textContent = `+ ${pName} 지불 내역 추가`;
  }

  function updateItemHintInDom(personId, itemId) {
    const person = state.people.find((p) => p.id === personId);
    const item = person?.items.find((i) => i.id === itemId);
    const itemEl = els.peopleList.querySelector(`[data-item-id="${itemId}"]`);
    if (!item || !itemEl) return;

    const amt = parseMoney(item.amount);
    const pers = parseMoney(item.personal);
    const over = pers > amt && amt > 0;
    const net = Math.max(0, amt - Math.min(pers, amt));

    let hintEl = itemEl.querySelector('.expense-net-hint');
    if (pers > 0) {
      if (!hintEl) {
        hintEl = document.createElement('div');
        itemEl.appendChild(hintEl);
      }
      hintEl.className = `expense-net-hint ${over ? 'is-error' : ''}`;
      hintEl.innerHTML = `
        <span>${over ? '사비가 결제액보다 큽니다 (0원 반영)' : `정산 반영액 (${fmtNum(amt)} - 사비 ${fmtNum(pers)})`}</span>
        <strong>${fmtWon(net)}</strong>
      `;
    } else if (hintEl) {
      hintEl.remove();
    }
  }

  // ===== Event Listeners =====
  els.meetingTitle.addEventListener('input', (e) => {
    state.title = e.target.value;
    saveLocal();
    renderResults();
  });

  els.meetingDate.addEventListener('change', (e) => {
    state.date = e.target.value || todayISO();
    saveLocal();
    renderResults();
  });

  els.roundingUnit.addEventListener('change', (e) => {
    state.unit = Number(e.target.value) || 1;
    saveLocal();
    renderResults();
  });

  els.roundingMode.addEventListener('change', (e) => {
    state.rounding = e.target.value;
    saveLocal();
    renderResults();
  });

  els.chkIncludeLink.addEventListener('change', () => {
    renderResults();
  });

  // Add person
  els.addPersonForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = els.newPersonName.value.trim();
    if (!raw) {
      els.newPersonName.focus();
      showToast('참가자 이름을 입력해 주세요.');
      return;
    }
    // Support comma-separated quick add (e.g. "태호, 지민")
    const names = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    names.forEach((name) => {
      state.people.push({
        id: uid(),
        name: name.slice(0, 20),
        weight: 1,
        items: [{ id: uid(), memo: '', amount: 0, personal: 0 }],
      });
    });

    els.newPersonName.value = '';
    saveLocal();
    renderAll();
    showToast(`${names.join(', ')} 추가되었습니다.`);
  });

  // Delegated input events inside peopleList
  els.peopleList.addEventListener('input', (e) => {
    const target = e.target;
    const action = target.dataset.action;
    if (!action) return;

    const card = target.closest('[data-person-id]');
    if (!card) return;
    const personId = card.dataset.personId;
    const person = state.people.find((p) => p.id === personId);
    if (!person) return;

    if (action === 'person-name') {
      person.name = target.value;
      updatePersonSummaryInDom(personId);
      saveLocal();
      renderResults();
      return;
    }

    if (action === 'weight-custom') {
      const w = parseWeight(target.value);
      person.weight = w;
      card.querySelectorAll('.weight-btn').forEach((btn) => {
        btn.classList.toggle('active', parseFloat(btn.dataset.val) === w);
      });
      saveLocal();
      renderResults();
      return;
    }

    const itemEl = target.closest('[data-item-id]');
    if (!itemEl) return;
    const itemId = itemEl.dataset.itemId;
    const item = person.items.find((i) => i.id === itemId);
    if (!item) return;

    if (action === 'memo') {
      item.memo = target.value;
      saveLocal();
      renderResults();
    } else if (action === 'amount') {
      const num = parseMoney(target.value);
      item.amount = num;
      if (target.value !== (num > 0 ? String(num) : '')) {
        target.value = num > 0 ? String(num) : '';
      }
      updatePersonSummaryInDom(personId);
      updateItemHintInDom(personId, itemId);
      saveLocal();
      renderResults();
    } else if (action === 'personal') {
      const num = parseMoney(target.value);
      item.personal = num;
      if (target.value !== (num > 0 ? String(num) : '')) {
        target.value = num > 0 ? String(num) : '';
      }
      updatePersonSummaryInDom(personId);
      updateItemHintInDom(personId, itemId);
      saveLocal();
      renderResults();
    }
  });

  // Delegated click events inside peopleList
  els.peopleList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const card = btn.closest('[data-person-id]');
    if (!card) return;
    const personId = card.dataset.personId;
    const person = state.people.find((p) => p.id === personId);
    if (!person) return;

    if (action === 'remove-person') {
      state.people = state.people.filter((p) => p.id !== personId);
      saveLocal();
      renderAll();
      showToast('참가자가 삭제되었습니다.');
      return;
    }

    if (action === 'weight-preset') {
      const val = parseFloat(btn.dataset.val);
      person.weight = val;
      card.querySelectorAll('.weight-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const customInput = card.querySelector('[data-action="weight-custom"]');
      if (customInput) customInput.value = String(val);
      saveLocal();
      renderResults();
      return;
    }

    if (action === 'add-item') {
      person.items.push({ id: uid(), memo: '', amount: 0, personal: 0 });
      saveLocal();
      renderAll();
      return;
    }

    if (action === 'remove-item') {
      const itemEl = btn.closest('[data-item-id]');
      if (!itemEl) return;
      const itemId = itemEl.dataset.itemId;
      if (person.items.length <= 1) {
        person.items[0] = { id: uid(), memo: '', amount: 0, personal: 0 };
      } else {
        person.items = person.items.filter((i) => i.id !== itemId);
      }
      saveLocal();
      renderAll();
    }
  });

  // Header buttons
  $('btnSample').addEventListener('click', () => {
    state = createSampleState();
    saveLocal();
    renderAll();
    history.replaceState(null, '', getBaseUrl());
    showToast('예시 데이터를 불러왔습니다.');
  });

  $('btnReset').addEventListener('click', () => {
    if (!confirm('입력한 정산 내역을 모두 초기화할까요?')) return;
    state = createEmptyState();
    saveLocal();
    renderAll();
    history.replaceState(null, '', getBaseUrl());
    showToast('정산 내역이 초기화되었습니다.');
  });

  // Copy Kakao text buttons
  async function handleCopyKakao() {
    const text = els.kakaoPreview.textContent;
    const ok = await copyToClipboard(text);
    showToast(ok ? '카톡 정산문이 복사되었습니다!' : '복사에 실패했습니다. 텍스트를 직접 복사해 주세요.');
  }

  $('btnHeroKakao').addEventListener('click', handleCopyKakao);
  $('btnBottomKakao').addEventListener('click', handleCopyKakao);
  $('btnCopyText').addEventListener('click', handleCopyKakao);

  // Scroll to table
  $('btnScrollTable').addEventListener('click', () => {
    $('resultSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Direct plain share link copy
  $('btnShareLink').addEventListener('click', async () => {
    try {
      const hash = await encodePlainHash(state);
      const url = `${getBaseUrl()}${hash}`;
      history.replaceState(null, '', url);
      const ok = await copyToClipboard(url);
      showToast(ok ? '공유 링크가 복사되었습니다! 친구에게 보내보세요.' : '주소창 링크를 복사해 공유하세요.');
    } catch (err) {
      showToast(err.message || '공유 링크 생성에 실패했습니다.');
    }
  });

  // Encrypted share modal
  $('btnEncryptShare').addEventListener('click', () => {
    els.sharePassword.value = '';
    els.sharePassword.type = 'password';
    els.chkShowEncryptPw.checked = false;
    els.encryptError.classList.add('hidden');
    els.encryptModal.classList.remove('hidden');
    setTimeout(() => els.sharePassword.focus(), 50);
  });

  els.chkShowEncryptPw.addEventListener('change', (e) => {
    els.sharePassword.type = e.target.checked ? 'text' : 'password';
  });

  els.encryptForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = els.sharePassword.value.trim();
    if (!pw) {
      els.encryptError.textContent = '공유 암호를 입력해 주세요.';
      els.encryptError.classList.remove('hidden');
      return;
    }
    try {
      const hash = await encodeEncryptedHash(state, pw);
      const url = `${getBaseUrl()}${hash}`;
      history.replaceState(null, '', url);
      const ok = await copyToClipboard(url);
      els.encryptModal.classList.add('hidden');
      showToast(
        ok
          ? '🔒 암호화 공유 링크가 복사되었습니다! 친구에게 암호도 함께 알려주세요.'
          : '주소창의 암호화 링크를 복사해 공유하세요.'
      );
    } catch (err) {
      els.encryptError.textContent = err.message || '암호화 중 오류가 발생했습니다.';
      els.encryptError.classList.remove('hidden');
    }
  });

  // Decrypt modal
  els.chkShowDecryptPw.addEventListener('change', (e) => {
    els.unlockPassword.type = e.target.checked ? 'text' : 'password';
  });

  els.decryptForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = els.unlockPassword.value.trim();
    if (!pw) return;
    try {
      const decoded = await decodeEncryptedHash(pendingEncryptedHash, pw);
      state = decoded;
      pendingEncryptedHash = '';
      els.decryptModal.classList.add('hidden');
      showSharedBanner('🔒', '암호화 공유 링크를 정상적으로 열었습니다. 수정 후 다시 공유할 수 있어요.');
      renderAll();
      showToast('암호화 정산 내역을 불러왔습니다!');
    } catch (_) {
      els.decryptError.textContent = '암호가 올바르지 않거나 링크가 손상되었습니다.';
      els.decryptError.classList.remove('hidden');
      els.unlockPassword.select();
    }
  });

  $('btnCancelDecrypt').addEventListener('click', () => {
    pendingEncryptedHash = '';
    els.decryptModal.classList.add('hidden');
    history.replaceState(null, '', getBaseUrl());
    state = loadLocal() || createSampleState();
    renderAll();
  });

  // Close modal buttons & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  els.encryptModal.addEventListener('click', (e) => {
    if (e.target === els.encryptModal) els.encryptModal.classList.add('hidden');
  });

  $('btnCloseBanner').addEventListener('click', () => {
    els.sharedBanner.classList.add('hidden');
  });

  function showSharedBanner(icon, msg) {
    els.sharedBannerIcon.textContent = icon;
    els.sharedBannerMsg.textContent = msg;
    els.sharedBanner.classList.remove('hidden');
  }

  // ===== Init from URL Hash or LocalStorage =====
  async function initFromHashOrStorage() {
    const hash = location.hash || '';
    if (hash.startsWith('#d=')) {
      try {
        state = await decodePlainHash(hash.slice(3));
        showSharedBanner('🔗', '공유된 정산 내역을 불러왔습니다. 수정 후 새 링크로 다시 공유할 수 있어요.');
        renderAll();
        return;
      } catch (_) {
        showToast('공유 링크를 읽을 수 없어 기본 화면으로 열었습니다.');
      }
    } else if (hash.startsWith('#e=')) {
      pendingEncryptedHash = hash.slice(3);
      els.sharedBanner.classList.add('hidden');
      state = createEmptyState();
      renderAll();
      els.unlockPassword.value = '';
      els.unlockPassword.type = 'password';
      els.chkShowDecryptPw.checked = false;
      els.decryptError.classList.add('hidden');
      els.decryptModal.classList.remove('hidden');
      setTimeout(() => els.unlockPassword.focus(), 50);
      return;
    }

    state = loadLocal() || createSampleState();
    renderAll();
  }

  window.addEventListener('hashchange', () => {
    const h = location.hash || '';
    if (h.startsWith('#d=') || h.startsWith('#e=')) {
      initFromHashOrStorage();
    }
  });

  initFromHashOrStorage();
})();
