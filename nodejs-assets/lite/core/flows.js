
'use strict'
// ขั้นตอนหลังเข้าเกม: สมัคร/ล็อกอิน → เลือกโหมด (เมนูไอเท็ม หรือหน้าต่าง Dialog) → ยามเฝ้ากดซ้ำถ้ายังติดล็อบบี้
// ทำงานด้วยเหตุการณ์จากเซิร์ฟเวอร์ ไม่มีตัวจับเวลาวนรอบ (ใช้ setTimeout ครั้งเดียวเป็นช่วงๆ)
const P = require('./proto')

// พรีเซ็ตเซิร์ฟ (ค่าเดียวกับ Axbot บนคอม)
const PRESETS = {
  zero: { name: 'mc-zero.net', host: 'mc-zero.net', join: 'menu', hotbarSlot: 4, menuSlot: 13, menuDelay: 6 },
  siam: { name: 'play.siamcraft.net', host: 'play.siamcraft.net', join: 'menu', physics: true, hotbarSlot: 0, menuSlot: 11, menuDelay: 6, authOk: 'ยินดีต้อนรับ' },
  dream: { name: 'play.minedream.city', host: 'play.minedream.city', join: 'menu', hotbarSlot: 0, menuSlot: 13, menuDelay: 6 },
  mini: { name: 'play.minisand.online', host: 'play.minisand.online', join: 'dialog', hotbarSlot: 0, menuDelay: 6, modes: ['survival', 'smp', 'boxpvp'], mode: 'survival' },
  // Overmine: หน้าต่างรหัสผ่าน + PIN → เดินไปคลิก NPC ของโหมด (Classic = Allay, Fantasy = Vex, Oneblock = ผึ้ง) → ปิดหน้าต่างเลือกคลาส
  over: { name: 'play.overmine.online', host: 'play.overmine.online', join: 'npc', physics: true, menuDelay: 8, mode: 'classic', handSlot: 6, closeWins: 'คลาส|class' }
  // siam: แอดมินอนุญาตบอทฟาร์ม AFK แต่ต้องมีฟิสิกส์แบบเกมจริง (physics: true)
  // amory: หน้าต่างสมัคร (รหัส+อีเมล+ติ๊ก) → 2FA กดข้าม → เดินไปคลิกผึ้ง → Read Me ติ๊กครบแล้วกดเริ่มเล่น (ใช้ join: 'npc', mode: 'bee')
}

// ชนิดเอนทิตีของ NPC แต่ละโหมด (เลขชนิดของ 26.3 จากรายงานของเกม)
const NPC_TYPE = { '26.3': { classic: 2, fantasy: 142, oneblock: 11, bee: 11 } }
const NPC_NAME = { classic: 'Allay', fantasy: 'Vex', oneblock: 'ผึ้ง', bee: 'ผึ้ง' }

const CLOSE_RE = /ไม่|ปฏิเสธ|decline|deny|ปิด|ย้อนกลับ|back|ออก|cancel|ยกเลิก/
const label = (a) => P.plain(a && a.label).replace(/\s+/g, ' ').trim().toLowerCase()

function attach(bot, cfg, log) {
  const c = Object.assign({ menuDelay: 6, guardWait: 60, guardRounds: 3 }, cfg)
  const t = new Set()
  const later = (fn, ms) => { const h = setTimeout(() => { t.delete(h); fn() }, ms); t.add(h); return h }
  const ctx = { authSent: false, regSent: false, switched: false, round: 0, clicks: 0, dlgAt: {}, modeAt: 0 }

  // ---------- สมัคร / ล็อกอิน ----------
  // ด่านตรวจบอทของเซิร์ฟ ("อยู่นิ่งๆ ไม่ต้องกดอะไร"): ระหว่างตรวจ ห้ามส่งคำสั่ง/คลิกใดๆ
  const VERIFY = /anti-?bot.*(ตรวจ|verif)|ตรวจว่าคุณไม่ใช่บอท|ไม่ต้องกดอะไร|please wait.*verif|verifying/i
  const auth = (kind) => {
    if (ctx.verifying) { later(() => auth(kind), 2000); return }
    if (!c.password) return
    if (kind === 'register') { if (ctx.regSent) return; ctx.regSent = true; bot.chat('/register ' + c.password + ' ' + c.password); log('sys', 'สมัครบัญชีให้อัตโนมัติ (/register)') }
    else { if (ctx.authSent) return; ctx.authSent = true; bot.chat('/login ' + c.password); log('sys', 'ส่งคำสั่งเข้าสู่ระบบ (/login)') }
  }
  bot.on('chat', (m) => {
    const s = String(m)
    if (VERIFY.test(s) && !ctx.verifying) {
      ctx.verifying = true
      log('sys', 'เซิร์ฟเวอร์กำลังตรวจบอท — ยืนนิ่ง ไม่กดอะไรจนกว่าจะตรวจเสร็จ')
      // ไม่มีข้อความบอกว่าจบ: ถือว่าตรวจเสร็จเมื่อเปลี่ยนโลก หรือผ่านไป 20 วินาทีแล้วยังอยู่
      later(() => { if (ctx.verifying && !ctx.mapWait) { ctx.verifying = false; log('sys', 'ครบเวลาตรวจแล้ว ทำขั้นตอนต่อ') } }, 20000)
      return
    }
    if (/\/register|ยังไม่มีบัญชี|not registered|register first/i.test(s) && !/\/login/i.test(s)) later(() => auth('register'), 800)
    else if (/\/login|เข้าสู่ระบบ|please log ?in/i.test(s)) later(() => auth('login'), 800)
    if (c.authOk && s.indexOf(c.authOk) >= 0 && !ctx.authOk) { ctx.authOk = true; log('sys', 'ล็อกอินผ่าน') }
  })

  // ได้แผนที่ช่วงแรกหลังเข้าเกม = แผนที่ยืนยันตัวตน: ยืนนิ่งรอคนพิมพ์คำตอบ (โปรแกรมแสดงรูปให้ดู) · บอทไม่อ่านแผนที่เอง
  bot.on('map', () => {
    if (ctx.switched || ctx.mapWait || Date.now() - (ctx.readyAt || Date.now()) > 120000) return
    if (c.join === 'npc') return   // เซิร์ฟแบบเดินหา NPC ไม่มีแผนที่ยืนยันตัวตน (แผนที่ในล็อบบี้เป็นของธรรมดา)
    ctx.mapWait = true; ctx.verifying = true
    log('sys', 'เซิร์ฟเวอร์ส่งแผนที่ให้ยืนยันตัวตน — ดูรูปแผนที่ในหน้าโปรแกรม แล้วพิมพ์คำตอบในช่องแชทของบอทนี้ (บอทจะยืนนิ่งรอ)')
    later(() => { if (ctx.verifying) { ctx.verifying = false; log('sys', 'รอคำตอบแผนที่ครบ 3 นาทีแล้ว ทำขั้นตอนต่อ') } }, 180000)
  })

  // ---------- เมนูไอเท็ม: ถือช่อง → คลิกขวา → รอหน้าต่าง → กดช่อง ----------
  const openMenu = (why) => {
    if (bot.state !== 'play' || ctx.switched) return
    if (ctx.verifying) { later(() => openMenu(why), 2000); return }
    bot.holdSlot(c.hotbarSlot || 0)
    later(() => { bot.useItem(); log('sys', 'คลิกขวาไอเท็มใน Hotbar ช่อง ' + (c.hotbarSlot || 0) + (why ? ' (' + why + ')' : '')) }, 300)
  }
  bot.on('window', (w) => {
    if (c.join !== 'menu' || ctx.switched) return
    later(() => {
      if (!bot.window || bot.window.id !== w.id) return
      bot.clickSlot(w.id, undefined, c.menuSlot, 0)
      ctx.clicks++; ctx.clickAt = Date.now()
      log('sys', 'กดช่อง ' + c.menuSlot + ' ในเมนู "' + w.title + '"')
    }, 600)
  })

  // ---------- หน้าต่าง Dialog (Minisand): ยอมรับกฎ → เข้าเล่น → Lobby → (เข็มทิศ) → โหมด ----------
  bot.on('dialog', (d) => {
    if (!d || c.join !== 'dialog' || (Array.isArray(d.inputs) && d.inputs.length)) return
    const acts = (Array.isArray(d.actions) ? d.actions : []).filter(a => a && a.action)
    const find = (re) => acts.find(a => { const l = label(a); return re.test(l) && !CLOSE_RE.test(l) })
    const mode = String(c.mode || 'survival').toLowerCase().replace(/[^a-z0-9]/g, '')
    let pick = null, why = ''
    if ((pick = find(/ยอมรับ|accept|agree|ตกลง/))) why = 'ยอมรับกฎ'
    else if ((pick = find(/เข้าเล่น|^play$|^เล่น$/))) why = 'เข้าเล่น'
    else if ((pick = find(/^lobby\b/))) why = 'Lobby'
    else if (acts.some(a => /^(survival|smp|boxpvp)\b/.test(label(a)))) {
      pick = acts.find(a => new RegExp('^' + mode + '\\b').test(label(a))); why = 'โหมด ' + mode.toUpperCase()
      if (!pick) { log('error', 'ไม่พบปุ่มโหมด "' + mode + '" (ปุ่มที่มี: ' + acts.map(label).join(' / ') + ')'); return }
    }
    if (!pick) return
    const now = Date.now()
    if (ctx.dlgAt[why] && now - ctx.dlgAt[why] < 3000) return
    if (/^โหมด/.test(why) && now - ctx.modeAt < 60000) return
    if (++ctx.clicks > 30) { if (ctx.clicks === 31) log('error', 'กดหน้าต่างเกิน 30 ครั้ง หยุดกดเอง'); return }
    ctx.dlgAt[why] = now
    if (why === 'ยอมรับกฎ') delete ctx.dlgAt['เข้าเล่น']
    const type = String(pick.action.type || '').replace('minecraft:', '')
    later(() => {
      if (/custom/.test(type)) bot.clickDialog(String(pick.action.id || ''))
      else if (/run_command/.test(type)) bot.chat('/' + String(pick.action.command || '').replace(/^\//, ''))
      else { log('error', 'ปุ่มชนิด ' + type + ' ยังไม่รองรับ'); return }
      log('sys', 'หน้าต่างเซิร์ฟเวอร์: กด "' + P.plain(pick.label) + '"')
      if (/^โหมด/.test(why)) { ctx.modeAt = Date.now(); ctx.clickAt = Date.now() }
      if (why === 'Lobby') later(() => openMenu('เปิดเมนูโหมด'), c.menuDelay * 1000)
    }, 900)
  })

  // ---------- หน้าต่างรหัสผ่าน / PIN (Overmine) ----------
  const digitOf = (a) => P.plain(a && a.label).replace(/\s+/g, '')
  const typedAdds = (tt, path) => { try { let n = tt; for (const k of path) n = typeof k === 'number' ? n.v[k] : n.v[k]; return n && n.t === 10 ? n : null } catch (e) { return null } }
  const fire = (act, tt, path, extra) => {
    const type = String(act.type || '').replace('minecraft:', '')
    if (/custom/.test(type)) {
      const adds = typedAdds(tt, path.concat(['additions']))
      const pay = { t: 10, v: Object.assign({}, adds ? adds.v : {}, extra || {}) }
      bot.clickDialog(String(act.id || ''), pay); return true
    }
    if (/run_command/.test(type)) {
      const vals = {}; for (const k in (extra || {})) vals[k] = String(extra[k].v)
      const cmd = String(act.command || act.template || '').replace(/\$\(([^)]+)\)/g, (m, k) => vals[k] !== undefined ? vals[k] : '').replace(/^\//, '').trim()
      if (cmd) bot.chat('/' + cmd); return !!cmd
    }
    log('error', 'ปุ่มชนิด ' + type + ' ยังไม่รองรับ'); return false
  }
  bot.on('dialog', (d, phase, tt) => {
    if (!d || c.join !== 'npc') return
    ctx.dlgLast = Date.now()
    const acts = Array.isArray(d.actions) ? d.actions : []
    // หน้ากด PIN: ปุ่มตัวเลข 0-9 ครบ → กด PIN ของบอททีละหลัก
    const digit = {}
    acts.forEach((a, i) => { const t = digitOf(a); if (/^\d$/.test(t) && a.action && !digit[t]) digit[t] = i })
    if (Object.keys(digit).length >= 10) {
      let pin = String(c.pin || '')
      if (!/^\d{4,8}$/.test(pin)) {
        pin = ''; for (let i = 0; i < 4; i++) pin += String(require('crypto').randomInt(10))
        c.pin = pin; if (c.onPin) c.onPin(pin)
        log('sys', 'ตั้ง PIN ให้บอทตัวนี้: ' + pin + ' (จำไว้ให้แล้ว)')
      }
      const title = P.plain(d.title)
      const st = ctx.pinSt = ctx.pinSt || { title: null, pos: 0, gen: 0, redo: 0 }
      if (st.title !== title) { st.title = title; st.pos = 0 } else if (st.pos >= pin.length) { st.pos = 0; if (++st.redo > 3) { log('error', 'กด PIN ครบแล้วแต่เซิร์ฟให้กดใหม่หลายรอบ — PIN ของบอทอาจไม่ตรงกับที่ตั้งไว้ในเซิร์ฟ'); return } }
      if (st.pos === 0) log('sys', 'หน้ากด PIN "' + (title || '-') + '" — กด PIN ให้อัตโนมัติ')
      const gen = ++st.gen
      const press = () => {
        if (gen !== st.gen || st.pos >= pin.length) return
        const i = digit[pin[st.pos++]]
        fire(acts[i].action, tt, ['actions', i, 'action'])
        const at = st.pos
        later(() => { if (gen === st.gen && st.pos === at) press() }, 1500)   // เซิร์ฟไม่ส่งหน้าต่างใหม่ → กดหลักถัดไปเอง
      }
      later(press, st.pos === 0 ? 900 : 350)
      return
    }
    // หน้าต่างกรอกรหัสผ่าน (สมัคร = 2 ช่อง / เข้าสู่ระบบ = 1 ช่อง)
    const inps = Array.isArray(d.inputs) ? d.inputs : []
    const isPass = (x) => /pass|pwd|รหัส/i.test(String(x.key || '') + ' ' + P.plain(x.label)) && !/pin/i.test(P.plain(x.label))
    if (inps.some(isPass)) {
      if (!c.password) { log('error', 'หน้าต่างขอรหัสผ่าน แต่บอทตัวนี้ยังไม่ได้ตั้งรหัสผ่าน'); return }
      const extra = {}
      for (const x of inps) {
        const k = String(x.key || ''), ty = String(x.type || '').replace('minecraft:', '')
        const isMail = /mail|อีเมล/i.test(k + ' ' + P.plain(x.label))
        if (ty === 'text') extra[k] = { t: 8, v: isPass(x) ? String(c.password).slice(0, Number(x.max_length) || 32) : isMail ? String((typeof c.email === 'function' ? c.email() : c.email) || '').slice(0, Number(x.max_length) || 100) : String(x.initial || '') }
        else if (ty === 'boolean') extra[k] = { t: 1, v: 1 }
        else if (ty === 'number_range') extra[k] = { t: 5, v: Number(x.initial !== undefined ? x.initial : x.start) || 0 }
      }
      let act = null, path = null
      if (acts.length) { let ix = acts.findIndex(a => a && a.action && !CLOSE_RE.test(label(a))); if (ix < 0) ix = 0; act = acts[ix].action; path = ['actions', ix, 'action'] } else if (d.action) { act = d.action.action || d.action; path = d.action.action ? ['action', 'action'] : ['action'] } else if (d.yes && d.yes.action) { act = d.yes.action; path = ['yes', 'action'] }
      if (!act) return
      const key = 'pass:' + P.plain(d.title)
      if (ctx.dlgAt[key] && Date.now() - ctx.dlgAt[key] < 3000) return
      ctx.dlgAt[key] = Date.now()
      later(() => { if (fire(act, tt, path, extra)) { ctx.authSent = true; log('sys', 'กรอกรหัสผ่านในหน้าต่าง "' + P.plain(d.title) + '" ให้อัตโนมัติ') } }, 900)
      return
    }
    // หน้าต่างที่ปลอดภัยให้กดเอง (เหมือนโหมดปกติ): มีแต่ช่องติ๊ก (เช่น Read Me) → ติ๊กครบแล้วกด "เริ่มเล่น"
    // ไม่มีช่องกรอกเลย (เช่น ตั้ง 2FA) → กด "ข้าม" · หน้าต่างอื่นไม่กดเอง
    const allBool = inps.length > 0 && inps.every(x => /boolean/.test(String(x.type || '')))
    if (acts.length && (allBool || !inps.length)) {
      const want = allBool ? /เริ่ม|start|play|accept|agree|ยอมรับ|ตกลง|continue|ต่อไป|เข้าใจ/i : /ข้าม|skip|later|ภายหลัง|no thanks/i
      const bad = /ออก|leave|quit|exit|cancel|ยกเลิก|disconnect/i
      const ix = acts.findIndex(a => a && a.action && want.test(label(a)) && !bad.test(label(a)))
      if (ix < 0) return
      const key = 'safe:' + P.plain(d.title) + ':' + ix
      if (ctx.dlgAt[key] && Date.now() - ctx.dlgAt[key] < 5000) return
      ctx.dlgAt[key] = Date.now()
      const extra = {}
      if (allBool) for (const x of inps) extra[String(x.key || '')] = { t: 1, v: 1 }
      later(() => { if (fire(acts[ix].action, tt, ['actions', ix, 'action'], extra)) log('sys', (allBool ? 'ติ๊กครบทั้ง ' + inps.length + ' ข้อ และ' : '') + 'กด "' + P.plain(acts[ix].label) + '" ในหน้าต่างของเซิร์ฟเวอร์ให้อัตโนมัติ') }, 900)
    }
  })

  // ---------- เดินไปคลิก NPC เลือกโหมด (Overmine) ----------
  const stopWalk = () => { if (bot.phys) { bot.phys.ctl.forward = false; bot.phys.ctl.jump = false; bot.phys.ctl.side = 0 } clearInterval(ctx.walkTimer); ctx.walkTimer = null }
  bot.on('teleported', () => { if (ctx.walkTimer) ctx.pulls = (ctx.pulls || 0) + 1 })
  const goNpc = (attempt) => {
    if (ctx.switched || bot.state !== 'play' || !bot.pos || !bot.phys) return
    if (ctx.verifying || (ctx.dlgLast && Date.now() - ctx.dlgLast < 4000)) { later(() => goNpc(attempt), 2000); return }
    if (c.handSlot !== undefined && c.handSlot !== null) bot.holdSlot(c.handSlot)
    const mode = String(c.mode || 'classic').toLowerCase()
    const tid = (NPC_TYPE[bot.o.version] || {})[mode]
    if (tid === undefined) { log('error', 'ยังไม่รู้จัก NPC ของโหมด "' + mode + '" ในเวอร์ชัน ' + bot.o.version); return }
    const me = bot.pos
    const list = [...(bot.ents || new Map()).values()].filter(e => e.type === tid).map(e => ({ e, d: Math.hypot(e.x - me.x, e.z - me.z) })).sort((a, b) => a.d - b.d)
    if (!list.length) {
      if (attempt < 8) { if (attempt === 1 || attempt === 4) log('sys', 'ยังไม่เห็น ' + NPC_NAME[mode] + ' ในล็อบบี้ รอสักครู่'); later(() => goNpc(attempt + 1), 3000) } else {
        const names = require('../packets/' + bot.o.version + '-entities.json'), seen = {}
        for (const e of (bot.ents || new Map()).values()) { const k = names[e.type] || ('#' + e.type); const d = Math.round(Math.hypot(e.x - me.x, e.z - me.z)); if (k !== 'player' && (seen[k] === undefined || d < seen[k])) seen[k] = d }
        log('error', 'ไม่พบ ' + NPC_NAME[mode] + ' (NPC โหมด ' + mode + ') ในล็อบบี้ · ตัวที่เห็นอยู่: ' + (Object.keys(seen).map(k => k + ' ' + seen[k] + 'm').join(', ') || 'ไม่มีเลย'))
      }
      return
    }
    const npc = list[0].e
    log('sys', 'พบ ' + NPC_NAME[mode] + ' ห่าง ' + Math.round(list[0].d) + ' บล็อก — เดินไปคลิก' + (attempt > 1 ? ' [ครั้งที่ ' + attempt + ']' : ''))
    ctx.pulls = 0; ctx.stuckNote = 0
    let lastP = { x: me.x, z: me.z }, lastT = Date.now(), stuck = 0
    const t0 = Date.now()
    stopWalk()
    ctx.walkTimer = setInterval(() => {
      if (ctx.switched || bot.state !== 'play' || !bot.pos) { stopWalk(); return }
      const p = bot.pos
      // ระยะเอื้อมแบบตัวเกม: จากระดับตา ถึงจุดใกล้สุดของกล่องตัว NPC (เซิร์ฟยอมให้คลิกราว 3 บล็อก)
      const ey = p.y + 1.62, w = 0.35
      const cx = Math.max(npc.x - w, Math.min(p.x, npc.x + w)), cy = Math.max(npc.y, Math.min(ey, npc.y + 0.6)), cz = Math.max(npc.z - w, Math.min(p.z, npc.z + w))
      const reach = Math.hypot(cx - p.x, cy - ey, cz - p.z)
      if (reach <= 2.8 || (stuck >= 2 && reach <= 3.0)) {
        stopWalk()
        bot.lookAt(npc.x, npc.y + 0.4, npc.z)
        later(() => {
          bot.interact(npc.id); ctx.clickAt = Date.now(); ctx.clicks++
          log('sys', 'คลิก ' + NPC_NAME[mode] + ' แล้ว (เดิน ' + ((Date.now() - t0) / 1000).toFixed(1) + ' วิ' + (ctx.pulls ? ' · โดนดึงกลับ ' + ctx.pulls + ' ครั้ง' : '') + ')')
          later(() => { if (!ctx.switched && attempt < (c.guardRounds || 3) + 1) { log('sys', 'คลิกแล้วยังไม่ย้ายโหมด ลองใหม่'); goNpc(attempt + 1) } }, 12000)
        }, 250)
        return
      }
      bot.lookAt(npc.x, p.y + 1.62, npc.z)
      bot.phys.ctl.forward = true
      if (Date.now() - lastT >= 1000) {
        const moved = Math.hypot(p.x - lastP.x, p.z - lastP.z)
        stuck = moved < 0.3 ? stuck + 1 : 0
        lastP = { x: p.x, z: p.z }; lastT = Date.now()
      }
      bot.phys.ctl.jump = stuck > 0   // ติดขอบ/บล็อก → กระโดดข้าม
      // ติดนานเกิน 2 วิ → ก้าวข้างสลับซ้าย/ขวา (ซ้าย 2 วิ แล้วขวา 2 วิ) เพื่ออ้อมสิ่งกีดขวาง
      bot.phys.ctl.side = stuck >= 2 ? (Math.floor((stuck - 2) / 2) % 2 === 0 ? 1 : -1) : 0
      if (stuck === 2 && !ctx.stuckNote) {
        ctx.stuckNote = 1
        const fx = Math.floor(p.x - Math.sin(bot.yaw * Math.PI / 180)), fz = Math.floor(p.z + Math.cos(bot.yaw * Math.PI / 180)), fy = Math.floor(p.y)
        const st = (y) => { try { return bot.world.state(fx, y, fz) } catch (e) { return '?' } }
        log('sys', '[ดีบัก] ติดที่ ' + [p.x, p.y, p.z].map(v => v.toFixed(1)).join(', ') + ' · บล็อกข้างหน้า ' + [st(fy - 1), st(fy), st(fy + 1), st(fy + 2)].join('/') + ' · NPC อยู่ ' + [npc.x, npc.y, npc.z].map(v => v.toFixed(1)).join(', '))
      }
      if (stuck >= 12 || Date.now() - t0 > 60000) {
        stopWalk(); log('error', 'เดินไปหา NPC ไม่ถึง (ติดสิ่งกีดขวาง · ห่างอีก ' + reach.toFixed(1) + ' บล็อก)')
        if (attempt < (c.guardRounds || 3) + 1) later(() => goNpc(attempt + 1), 5000)
      }
    }, 100)
  }
  bot.on('window', (w) => {
    if (c.join !== 'npc' || !c.closeWins) return
    if (new RegExp(c.closeWins, 'i').test(w.title)) later(() => { if (bot.window && bot.window.id === w.id) { bot.closeWindow(w.id); log('sys', 'ปิดหน้าต่าง "' + w.title + '"') } }, 700)
  })

  // ---------- เปลี่ยนโลกหลังกด = เข้าโหมดสำเร็จ ----------
  bot.on('worldChange', () => {
    stopWalk()
    if (ctx.verifying) { ctx.verifying = false; ctx.mapWait = false; log('sys', 'ผ่านด่านตรวจบอทแล้ว') }
    if (ctx.clickAt && Date.now() - ctx.clickAt < 30000 && !ctx.switched) { ctx.switched = true; log('sys', 'ย้ายเข้าโหมดหลักสำเร็จ'); bot.emit('switched') }
  })

  // ---------- เริ่มหลังพร้อม + ยามเฝ้า: ยังไม่ย้ายโหมด → เปิดเมนูซ้ำ ----------
  // NPC: ทุกครั้งที่โหลดโลกเสร็จ (รวมหลังเซิร์ฟย้ายจากหน้าล็อกอินมาล็อบบี้) และยังไม่ได้เข้าโหมด → นับเวลาแล้วไปหา NPC
  bot.on('ready', () => {
    if (c.join !== 'npc' || ctx.switched) return
    clearTimeout(ctx.npcT); stopWalk()
    ctx.npcT = later(() => goNpc(1), c.menuDelay * 1000)
  })
  bot.once('ready', () => {
    ctx.readyAt = Date.now()
    if (c.join === 'menu') {
      later(() => openMenu(), c.menuDelay * 1000)
      const guard = () => {
        if (ctx.switched || bot.state !== 'play') return
        if (++ctx.round > c.guardRounds) { log('error', 'เปิดเมนูซ้ำครบ ' + c.guardRounds + ' รอบแล้วยังไม่เข้าโหมด — เช็กเลขช่อง Hotbar/เมนูในตั้งค่า'); return }
        log('sys', 'ยังอยู่ล็อบบี้ เปิดเมนูซ้ำ รอบที่ ' + ctx.round)
        if (bot.window) bot.closeWindow(bot.window.id)
        openMenu(); later(guard, c.guardWait * 1000)
      }
      later(guard, c.guardWait * 1000)
    }
    if (c.join !== 'npc' && c.loginDelay !== 0 && c.password) later(() => { if (!ctx.authSent && !ctx.regSent) auth('login') }, (c.loginDelay || 3) * 1000)
  })

  bot.once('end', () => { stopWalk(); for (const h of t) clearTimeout(h); t.clear() })
  return ctx
}

module.exports = { PRESETS, attach, _npcType: NPC_TYPE }