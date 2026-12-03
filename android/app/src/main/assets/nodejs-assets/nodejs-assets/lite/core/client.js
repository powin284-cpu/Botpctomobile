}'use strict'
// Axbot Lite: บอทเบา คุยกับเซิร์ฟเวอร์ตรงๆ ตามตารางแพ็กเก็ตของเวอร์ชันนั้น (ไม่ใช้ Java/ViaProxy)
// หลักการประหยัดทรัพยากร:
//  - ไม่ถอดข้อมูลแผนที่/เอนทิตี (ข้ามแพ็กเก็ตที่ไม่ใช้ทันทีหลังอ่านเลข id)
//  - ขอระยะมองเห็นต่ำสุด และบอกเซิร์ฟเวอร์ให้ส่งแผนที่ช้าๆ
//  - ไม่มีตัวจับเวลารายติ๊ก: บอทยืนนิ่ง ตอบเฉพาะสิ่งที่เซิร์ฟเวอร์ถาม
const net = require('net')
const zlib = require('zlib')
const crypto = require('crypto')
const { EventEmitter } = require('events')
const fs = require('fs')
const path = require('path')
const P = require('./proto')
const { World } = require('./world')
const { Physics } = require('./physics')
const I = require('./items')
// รูปแบบตัวเลขบนสกอร์บอร์ด: 0 = ซ่อนเลข · 1 = มีสไตล์ (NBT) · 2 = ข้อความตายตัว
// ข้ามค่าข้อมูลเอนทิตี 1 ช่องตามชนิด (ลำดับชนิดของ 26.3) · คืน false = ชนิดที่ไม่อ่าน (ให้หยุด)
function skipData (r, t, ver) {
  switch (t) {
    case 0: r.u8(); return true
    case 1: case 12: case 14: case 15: case 19: case 20: case 35: case 36: case 37: case 38: case 42: case 43: r.vi(); return true
    case 2: r.vl ? r.vl() : r.vi(); return true
    case 3: r.f32(); return true
    case 4: r.str(); return true
    case 5: r.anonNbt(); return true
    case 6: if (r.bool()) r.anonNbt(); return true
    case 7: I.readSlot(r, ver); return true
    case 8: r.bool(); return true
    case 9: case 39: r.f32(); r.f32(); r.f32(); return true
    case 10: r.bytes(8); return true
    case 11: if (r.bool()) r.bytes(8); return true
    case 13: if (r.bool()) r.bytes(16); return true
    case 40: r.f32(); r.f32(); r.f32(); r.f32(); return true
    default: return false
  }
}
function numFmt (r) { const t = r.vi(); return { number_format: t, styling: t === 0 ? null : r.anonNbt() } }

// tpPos: ตั้งแต่ 26.2/26.3 แพ็กเก็ตยืนยันการย้ายตำแหน่งมีตำแหน่ง+มุมหันแนบไปด้วย (ตรวจจาก server.jar 26.3 แล้ว)
const VERSIONS = { '26.3': { protocol: 777, table: '26.3.json', tpPos: true }, '26.1': { protocol: 775, table: '26.1-test.json' } }
const TABLES = {}
function tableFor(ver) {
  const v = VERSIONS[ver]
  if (!v) throw new Error('ยังไม่รองรับเวอร์ชัน ' + ver)
  if (!TABLES[ver]) TABLES[ver] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'packets', v.table), 'utf8'))
  return TABLES[ver]
}
const MAX_PACKET = 8 * 1024 * 1024

class LiteBot extends EventEmitter {
  constructor(opt) {
    super()
    this.o = Object.assign({ port: 25565, version: '26.3', viewDistance: 2, locale: 'th_th', timeoutSec: 40 }, opt)
    this.T = tableFor(this.o.version)
    this.protocol = VERSIONS[this.o.version].protocol
    this.state = 'idle'
    this.sock = null
    this.thr = -1
    this.buf = Buffer.alloc(0)
    this.seq = 0
    this.health = 20
    this.inGame = false
    this.lastRx = 0
    this.trace = []   // แพ็กเก็ต 20 ตัวล่าสุด (เข้า/ออก) ไว้ดูตอนหลุด
    // ฟิสิกส์ (เปิดเฉพาะเซิร์ฟที่ตั้งไว้): แผนที่รอบตัว + ติ๊กละ 50ms
    if (this.o.physics) { this.world = new World(this.o.version); this.phys = new Physics(this, this.world) }
  }

  log(kind, text) { this.emit('log', kind, text) }

  connect() {
    const o = this.o
    this.state = 'handshake'; this.thr = -1; this.buf = Buffer.alloc(0); this.inGame = false
    const s = this.sock = net.connect({ host: o.host, port: o.port })
    s.setNoDelay(true)
    this.t0 = Date.now(); this.trace = []
    s.on('connect', () => {
      this.lastRx = Date.now()
      this.rawSend(Buffer.concat([P.varint(0), P.varint(this.protocol), P.str(o.serverHost || o.host), P.u16(o.port), P.varint(2)]))
      this.state = 'login'
      this.send('hello', P.str(o.username), P.offlineUuid(o.username))
      this.log('sys', 'เชื่อมต่อแล้ว กำลังล็อกอินเป็น ' + o.username)
    })
    s.on('data', (d) => this.onData(d))
    s.on('error', (e) => { this.note('✖' + (e.code || '') + ' ' + (e.message || '').slice(0, 60) + ' · ค้างในบัฟเฟอร์ ' + this.buf.length + 'B'); this.endReason = this.endReason || ('การเชื่อมต่อผิดพลาด: ' + (e.code || e.message)) })
    s.on('close', (hadErr) => {
      this.note('■ปิด' + (hadErr ? '(มีข้อผิดพลาด)' : '') + (s.destroyed && this.selfClose ? '(บอทปิดเอง)' : ''))
      clearInterval(this.watch); this.watch = null
      if (this.phys) this.phys.stop()
      const was = this.state
      if (this.o.trace && (was === 'play' || was === 'configuration')) this.log('sys', '[ตรวจ] แพ็กเก็ตล่าสุดก่อนหลุด (ช่วง ' + was + '): ' + this.traceText())
      this.state = 'closed'; this.inGame = false
      this.emit('end', this.endReason || (was === 'play' ? 'หลุดจากเซิร์ฟเวอร์' : 'เชื่อมต่อไม่สำเร็จ'))
      this.endReason = null
    })
    // ตัวเฝ้าเดียว ทุก 5 วินาที: ไม่มีข้อมูลเข้ามานานเกิน → ถือว่าหลุด
    this.watch = setInterval(() => {
      if (Date.now() - this.lastRx > o.timeoutSec * 1000) { this.endReason = 'เซิร์ฟเวอร์ไม่ตอบสนองเกิน ' + o.timeoutSec + ' วินาที'; this.close() }
    }, 5000)
  }

  note(x) {
    const t = this.trace, last = t[t.length - 1]
    if (last && last.x === x) { last.n++; return }   // ซ้ำติดกัน (เช่น จบติ๊ก) รวมเป็นบรรทัดเดียว
    t.push({ x, n: 1, at: Date.now() }); if (t.length > 60) t.shift()
  }
  traceText() { const t0 = this.t0 || (this.trace.length ? this.trace[0].at : 0); return this.trace.map(e => (e.at - t0) + 'ms ' + e.x + (e.n > 1 ? ' ×' + e.n : '')).join(' · ') }

  close() { this.selfClose = true; try { if (this.sock) this.sock.destroy() } catch (e) { /* ข้าม */ } }

  // ---------- ส่ง ----------
  rawSend(body) {
    if (!this.sock || this.sock.destroyed) return
    let frame
    if (this.thr >= 0) {
      if (body.length >= this.thr) { const z = zlib.deflateSync(body); frame = Buffer.concat([P.varint(body.length), z]) }
      else frame = Buffer.concat([P.varint(0), body])
    } else frame = body
    this.sock.write(Buffer.concat([P.varint(frame.length), frame]))
  }
  send(name, ...parts) {
    const t = this.T[this.state]
    const id = t && t.s[name]
    if (id === undefined) { this.log('error', 'ไม่รู้จักแพ็กเก็ต ' + name + ' ในช่วง ' + this.state); return false }
    this.note('↑' + name)
    this.rawSend(Buffer.concat([P.varint(id)].concat(parts)))
    return true
  }

  // ---------- รับ ----------
  onData(d) {
    this.lastRx = Date.now()
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d
    let at = 0
    while (true) {
      // อ่านความยาวเฟรม
      let len = 0, sh = 0, p = at, ok = false
      while (p < this.buf.length && p - at < 5) { const b = this.buf[p++]; len |= (b & 0x7f) << sh; sh += 7; if (!(b & 0x80)) { ok = true; break } }
      if (!ok) break
      if (len > MAX_PACKET) { this.endReason = 'แพ็กเก็ตใหญ่ผิดปกติ'; this.close(); return }
      if (this.buf.length - p < len) break
      const frame = this.buf.subarray(p, p + len)
      at = p + len
      try { this.onFrame(frame) } catch (e) { this.log('error', 'อ่านแพ็กเก็ตไม่ได้: ' + e.message) }
      if (this.state === 'closed') return
    }
    this.buf = at >= this.buf.length ? Buffer.alloc(0) : Buffer.from(this.buf.subarray(at))
  }
  onFrame(frame) {
    let body = frame
    if (this.thr >= 0) {
      const r = new P.Reader(frame)
      const dataLen = r.vi()
      body = dataLen === 0 ? frame.subarray(r.i) : this.inflate(frame.subarray(r.i), dataLen)
      if (!body) return
    }
    const r = new P.Reader(body)
    const id = r.vi()
    const name = this.T[this.state] && this.T[this.state].c[id]
    this.note('↓' + (name || ('#' + id)) + (body.length > 2000 ? '(' + Math.round(body.length / 1024) + 'KB)' : ''))
    if (!name) return
    const h = H[this.state] && H[this.state][name]
    if (h) h.call(this, r, body)
  }
  // ข้ามการคลายบีบอัดของแพ็กเก็ตใหญ่ที่ไม่ได้ใช้ (แผนที่) โดยดูเลข id จากส่วนหัวที่คลายมาแค่นิดเดียว
  inflate(z, dataLen) {
    if (dataLen > 32768) {
      const head = peekId(z)
      if (head !== null) {
        const name = this.T[this.state] && this.T[this.state].c[head]
        if (!name || !(H[this.state] && H[this.state][name])) return null
      }
    }
    return zlib.inflateSync(z)
  }

  // ---------- คำสั่งที่ใช้จากภายนอก ----------
  chat(text) {
    text = String(text || '').trim()
    if (!text || this.state !== 'play') return false
    if (text[0] === '/') return this.send('chat_command', P.str(text.slice(1)))
    return this.send('chat', P.str(text), P.i64(Date.now()), crypto.randomBytes(8), P.bool(false), P.varint(0), Buffer.alloc(3), P.u8(1))
  }
  holdSlot(i) { this.held = i; return this.state === 'play' && this.send('set_carried_item', P.i16(i)) }
  useItem() { return this.state === 'play' && this.send('use_item', P.varint(0), P.varint(++this.seq), P.f32(this.yaw || 0), P.f32(this.pitch || 0)) }
  // คลิกช่องในหน้าต่าง · mode: 0 = คลิกปกติ, 4 = ทิ้ง (Q) · ไม่ส่งการคาดเดาผล เซิร์ฟเวอร์จะส่งของจริงกลับมาเอง
  clickSlot(windowId, stateId, slot, button, mode) {
    // เราบอกเซิร์ฟว่าคาดว่าเมาส์ว่าง · เซิร์ฟส่งของบนเมาส์มาเฉพาะตอนไม่ตรงกับที่คาด → ตั้งเป็นว่างไว้ก่อน
    this.cursor = null
    return this.state === 'play' && this.send('container_click', P.varint(windowId), P.varint(stateId !== undefined ? stateId : ((this.stateIds && this.stateIds[windowId]) || 0)), P.i16(slot), P.i8(button || 0), P.varint(mode || 0), P.varint(0), P.bool(false))
  }
  closeWindow(windowId) { if (this.window && this.window.id === windowId) { this.window = null; this.emit('windowClose') } return this.state === 'play' && this.send('container_close', P.varint(windowId)) }
  // กดปุ่มหน้าต่าง Dialog แบบส่งข้อมูลกลับ: payload = NBT แบบมีชนิด (compound) หรือ null
  clickDialog(actionId, payload) { const tag = P.nbtWrite(payload || null); return this.send('custom_click_action', P.str(actionId), P.varint(tag.length), tag) }
  // คลิกขวาเอนทิตี (เช่น NPC เลือกโหมด) · 26.3: เลขเอนทิตี + มือ + จุดที่คลิก (ส่งจุด 0) + ย่อตัว
  interact(entityId) { return this.state === 'play' && this.send('interact', P.varint(entityId), P.varint(0), P.u8(0), P.bool(false)) }
  // หันหน้าไปจุดหนึ่ง (องศาแบบตัวเกม)
  lookAt(x, y, z) {
    if (!this.pos) return
    const dx = x - this.pos.x, dy = y - (this.pos.y + 1.62), dz = z - this.pos.z
    this.yaw = -Math.atan2(dx, dz) * 180 / Math.PI
    this.pitch = -Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI
  }
  respawn() { return this.state === 'play' && this.send('client_command', P.varint(0)) }

  entMove(r, rot) {
    const id = r.vi(); const props = r.vi(); const steps = props >>> 1
    let dx = 0, dy = 0, dz = 0
    if (steps > 0) { for (let i = 0; i < steps; i++) { r.vi(); dx += r.i16(); dy += r.i16(); dz += r.i16() } } else { dx = r.i16(); dy = r.i16(); dz = r.i16() }
    const e = this.ents && this.ents.get(id)
    if (e) { e.x += dx / 4096; e.y += dy / 4096; e.z += dz / 4096 }
  }

  // อ่านไอเท็มไม่ได้: จดชนิดที่ยังไม่รองรับ (ครั้งเดียวต่อชนิด) ให้ผู้พัฒนาเพิ่มทีหลัง
  itemErr(e, where) {
    this.itemErrs = this.itemErrs || new Set()
    const k = e.compName || e.message
    if (this.itemErrs.has(k)) return
    this.itemErrs.add(k)
    this.log('error', 'อ่านไอเท็มไม่ได้ (' + where + '): ' + e.message)
  }

  sendInfo() {
    this.send('client_information', P.str(this.o.locale), P.i8(this.o.viewDistance), P.varint(0), P.bool(true), P.u8(0x7f), P.varint(1), P.bool(false), P.bool(true), P.varint(2))
  }
}

// ดูเลข id ของแพ็กเก็ตที่ถูกบีบอัด โดยคลายแค่ไม่กี่ไบต์แรก
function peekId(z) {
  try {
    const out = zlib.inflateSync(z.subarray(0, 48), { finishFlush: zlib.constants.Z_SYNC_FLUSH })
    return new P.Reader(out).vi()
  } catch (e) {
    return null
  }
}

// ---------- ตัวจัดการแพ็กเก็ตที่ต้องตอบ ----------
const H = {
  login: {
    login_disconnect(r) { const t = r.str(); let m = t; try { m = P.plain(JSON.parse(t)) } catch (e) { /* ข้อความธรรมดา */ } this.endReason = 'ถูกเตะตอนล็อกอิน: ' + m; this.emit('kick', m) },
    hello() { this.endReason = 'เซิร์ฟเวอร์นี้ต้องใช้บัญชีแท้ (online-mode) ยังไม่รองรับ'; this.close() },
    login_compression(r) { this.thr = r.vi() },
    login_finished() {
      this.send('login_acknowledged')
      this.state = 'configuration'
      // เหมือนตัวเกม: บอกชื่อไคลเอนต์ก่อน แล้วค่อยส่งการตั้งค่าผู้เล่น
      this.send('custom_payload', P.str('minecraft:brand'), P.str('vanilla'))
      this.sendInfo()
      this.log('sys', 'ล็อกอินผ่าน กำลังรับข้อมูลเซิร์ฟเวอร์')
      clearTimeout(this.cfgWait)
      this.cfgWait = setTimeout(() => { if (this.state === 'configuration') this.log('error', 'รอข้อมูลเซิร์ฟเวอร์นานผิดปกติ (20 วิ) — แพ็กเก็ตล่าสุด: ' + this.traceText()) }, 20000)
    }
  },
  configuration: {
    select_known_packs(r) {
      // ตอบเหมือนตัวเกม: มีชุดข้อมูลพื้นฐาน (minecraft:core) ของเวอร์ชันนี้ติดเครื่อง
      const n = r.vi(); const keep = []
      for (let i = 0; i < n; i++) { const ns = r.str(), id = r.str(), ver = r.str(); if (ns === 'minecraft' && id === 'core' && ver === this.o.version) keep.push(Buffer.concat([P.str(ns), P.str(id), P.str(ver)])) }
      this.send('select_known_packs', P.varint(keep.length), ...keep)
    },
    registry_data(r) {
      const reg = r.str().replace('minecraft:', '')
      // ชื่อในทะเบียนที่ไอเท็มอ้างเป็นเลข (เอนแชนต์, ลายเกราะ) → เก็บแค่ชื่อเรียงตามเลข
      if (reg === 'enchantment' || reg === 'trim_material' || reg === 'trim_pattern') {
        const n = r.vi(); const names = []
        for (let i = 0; i < n; i++) { names.push(r.str().replace('minecraft:', '')); if (r.bool()) r.anonNbt() }
        this.regs = this.regs || {}; this.regs[reg] = names
        return
      }
      if (!this.world) return
      if (reg !== 'dimension_type') return
      const n = r.vi(); const dims = []
      for (let i = 0; i < n; i++) { r.str(); const v = r.bool() ? r.anonNbt() : null; dims.push({ minY: v && typeof v.min_y === 'number' ? v.min_y : -64, height: v && typeof v.height === 'number' ? v.height : 384 }) }
      this.world.dims = dims
    },
    keep_alive(r) { this.send('keep_alive', r.bytes(8)) },
    ping(r) { this.send('pong', r.bytes(4)) },
    code_of_conduct() { this.send('accept_code_of_conduct') },
    // resource pack: ตอบแบบตัวเกมที่กดยอมรับ (ยอมรับ → โหลดเสร็จ → ใช้งานแล้ว) โดยไม่โหลดไฟล์จริง
    resource_pack_push(r) { const id = r.uuid(); this.send('resource_pack', id, P.varint(3)); this.send('resource_pack', id, P.varint(4)); this.send('resource_pack', id, P.varint(0)) },
    show_dialog(r) { const t = r.anonNbtT(); this.emit('dialog', P.nbtPlain(t), 'configuration', t) },
    disconnect(r) { const m = P.plain(r.anonNbt()); this.endReason = 'ถูกเตะ: ' + m; this.emit('kick', m) },
    finish_configuration() {
      this.send('finish_configuration')
      this.state = 'play'
      if (this.phys && this.inGame) this.phys.start()
      this.log('sys', 'เข้าเกมแล้ว')
    }
  },
  play: {
    keep_alive(r) { this.send('keep_alive', r.bytes(8)) },
    ping(r) { this.send('pong', r.bytes(4)) },
    login(r) {
      this.emit('board', 'login', {})   // เข้าโลก/เซิร์ฟใหม่ = ลืมสกอร์บอร์ดเก่า (เหมือนตัวเกม)
      this.entityId = r.i32(); r.bool()
      const nw = r.vi(); for (let i = 0; i < nw; i++) r.str()
      r.vi(); r.vi(); r.vi(); r.bool(); r.bool(); r.bool()
      const dim = r.vi()
      if (this.world) this.world.setDimension(dim)
      this.inGame = true; this.emit('spawn')
      if (this.phys) this.phys.start()
    },
    player_position(r) {
      const tid = r.vi()
      const x = r.f64(), y = r.f64(), z = r.f64()
      const vx = r.f64(), vy = r.f64(), vz = r.f64()
      const yaw = r.f32(), pitch = r.f32()
      const flags = r.i32()
      this.note('  ↳ tp#' + tid + ' y=' + y.toFixed(3) + ' flags=' + flags + ' v=' + [vx, vy, vz].map(v => v.toFixed(3)).join(','))
      // ค่าแบบสัมพัทธ์ (บิต) บวกจากตำแหน่งเดิม
      this.pos = { x: (flags & 1) && this.pos ? this.pos.x + x : x, y: (flags & 2) && this.pos ? this.pos.y + y : y, z: (flags & 4) && this.pos ? this.pos.z + z : z }
      this.yaw = (flags & 8) ? (this.yaw || 0) + yaw : yaw
      this.pitch = (flags & 16) ? (this.pitch || 0) + pitch : pitch
      const P3 = VERSIONS[this.o.version].tpPos
      if (P3) {
        // 26.3: ยืนยันพร้อมตำแหน่ง/มุมหันหลังย้าย (ตัวเกมรุ่นนี้ไม่ส่งแพ็กเก็ตตำแหน่งแยกตามมาแล้ว)
        this.send('accept_teleportation', P.varint(tid), P.f64(this.pos.x), P.f64(this.pos.y), P.f64(this.pos.z), P.f32(this.yaw), P.f32(this.pitch))
        this.note('  ↳ ยืนยัน y=' + this.pos.y.toFixed(3))
      } else {
        this.send('accept_teleportation', P.varint(tid))
        this.send('move_player_pos_rot', P.f64(this.pos.x), P.f64(this.pos.y), P.f64(this.pos.z), P.f32(this.yaw), P.f32(this.pitch), P.u8(this.phys ? 0 : 1))
      }
      this.emit('teleported')
      if (this.phys) {
        this.phys.teleported({ x: (flags & 32) ? this.phys.vel.x + vx : vx, y: (flags & 64) ? this.phys.vel.y + vy : vy, z: (flags & 128) ? this.phys.vel.z + vz : vz })
        if (!this.loaded && !this.waitLoad) { this.waitLoad = Date.now() }
      } else if (!this.loaded) { this.loaded = true; this.send('player_loaded'); this.emit('ready') }
    },
    game_event(r) { const ev = r.u8(); const v = r.f32(); this.note('  ↳ event=' + ev + ' v=' + v) },
    // ภาพแผนที่ (เช่น แผนที่ยืนยันตัวตนของเซิร์ฟ) → ส่งให้โปรแกรมแสดงให้คนดู แล้วคนพิมพ์ตอบเอง
    map_item_data(r) {
      const id = r.vi(); r.u8(); r.bool()
      if (r.bool()) {
        const n = r.vi()
        for (let i = 0; i < n; i++) {
          const ty = r.vi(); if (ty === 0) return   // ชนิดแบบฝังในแพ็กเก็ต (หายาก) อ่านต่อไม่ได้ ข้ามแพ็กเก็ตนี้
          r.u8(); r.u8(); r.u8(); if (r.bool()) r.anonNbt()
        }
      }
      const columns = r.u8(); if (!columns) return
      const rows = r.u8(), x = r.u8(), y = r.u8(), len = r.vi()
      this.emit('map', { itemDamage: id, columns, rows, x, y, data: Buffer.from(r.bytes(len)) })
    },
    chunk_batch_finished() { this.send('chunk_batch_received', P.f32(this.world ? 9 : 1)) },
    level_chunk_with_light(r) { if (this.world) this.world.readChunk(r) },
    forget_level_chunk(r) { if (this.world) { const z = r.i32(), x = r.i32(); this.world.unload(x, z) } },
    block_update(r) {
      if (!this.world) return
      const v = r.b.readBigInt64BE(r.i); r.i += 8
      const x = Number(v >> 38n), y = Number(BigInt.asIntN(12, v)), z = Number(BigInt.asIntN(26, v >> 12n))
      this.world.setBlock(x, y, z, r.vi())
    },
    section_blocks_update(r) {
      if (!this.world) return
      const v = r.b.readBigInt64BE(r.i); r.i += 8
      const sx = Number(v >> 42n), sz = Number(BigInt.asIntN(22, v >> 20n)), sy = Number(BigInt.asIntN(20, v))
      const n = r.vi()
      for (let i = 0; i < n; i++) { const e = r.vi(); const st = Math.floor(e / 4096), lp = e & 4095; this.world.setBlock(sx * 16 + (lp >> 8), sy * 16 + (lp & 15), sz * 16 + ((lp >> 4) & 15), st) }
    },
    set_health(r) {
      const h = r.f32()
      const was = this.health
      this.health = h
      this.food = r.vi(); this.saturation = r.f32()   // หลอดอาหาร 0-20 + ความอิ่มสะสม
      this.emit('health')
      if (h <= 0 && was > 0) { this.emit('death'); setTimeout(() => this.respawn(), 1500) }
    },
    respawn(r) { const dim = r.vi(); if (this.world) this.world.setDimension(dim); this.loaded = false; this.waitLoad = 0; this.window = null; this.ents = new Map(); this.emit('worldChange', 'respawn') },
    system_chat(r) { const c = r.anonNbt(); const bar = r.bool(); if (!bar) this.emit('chat', P.plain(c), 'system', c) },
    player_chat(r) {
      r.vi(); r.uuid(); r.vi()
      if (r.bool()) r.bytes(256)
      const msg = r.str()
      this.emit('chat', msg, 'player')
    },
    disguised_chat(r) { const c = r.anonNbt(); this.emit('chat', P.plain(c), 'player', c) },
    show_dialog(r) {
      const holder = r.vi()
      if (holder !== 0) { this.emit('dialog', null, 'registry', holder - 1); return }
      const t = r.anonNbtT(); this.emit('dialog', P.nbtPlain(t), 'play', t)
    },
    open_screen(r) { const id = r.vi(); const type = r.vi(); const raw = r.anonNbt(); this.window = { id, type, title: P.plain(raw), raw, slots: null }; this.emit('window', this.window) },
    container_set_content(r) {
      const w = r.vi(); const st = r.vi(); this.stateIds = this.stateIds || {}; this.stateIds[w] = st
      if (!this.o.items) return
      // อ่านของทุกช่อง (ช่องกระเป๋าตัวเอง = หน้าต่าง 0)
      const n = r.vi(), slots = new Array(n)
      try { for (let i = 0; i < n; i++) slots[i] = I.readSlot(r, this.o.version); this.cursor = I.readSlot(r, this.o.version) } catch (e) { this.itemErr(e, 'หน้าต่าง ' + w); return }
      // ตรวจความถูกต้อง: อ่านจบต้องพอดีแพ็กเก็ต (เหลือ/ขาด = ตัวอ่านเพี้ยน ไม่ใช้ข้อมูลชุดนี้)
      if (r.i !== r.b.length) { this.itemErr({ message: 'ข้อมูลไอเท็มไม่พอดีแพ็กเก็ต (ต่าง ' + (r.b.length - r.i) + ' ไบต์)', compName: 'len:' + w }, 'หน้าต่าง ' + w); return }
      if (w === 0) { this.inv = slots; this.emit('inventory', slots) } else {
        // หน้าต่างที่เปิดอยู่ (ร้านค้า/กล่อง): ช่องบน + กระเป๋าตัวเอง 36 ช่องท้าย
        if (this.window && this.window.id === w) {
          this.window.slots = slots
          // 36 ช่องท้ายของหน้าต่าง = กระเป๋าตัวเอง (ช่อง 9-44) → อัปเดตกระเป๋าไปพร้อมกัน (ปิดหน้าต่างแล้วเซิร์ฟไม่ส่งซ้ำ)
          if (this.inv && n >= 36) { for (let k = 0; k < 36; k++) this.inv[9 + k] = slots[n - 36 + k] }
        }
        this.emit('windowItems', w, slots)
      }
    },
    container_set_slot(r) {
      const w = r.vi(); const st = r.vi(); const slot = r.i16()
      this.stateIds = this.stateIds || {}; this.stateIds[w] = st
      if (!this.o.items) return
      let it; try { it = I.readSlot(r, this.o.version) } catch (e) { this.itemErr(e, 'ช่อง ' + slot); return }
      if (r.i !== r.b.length) { this.itemErr({ message: 'ข้อมูลไอเท็มไม่พอดีแพ็กเก็ต (ต่าง ' + (r.b.length - r.i) + ' ไบต์)', compName: 'len:s' }, 'ช่อง ' + slot); return }
      if (w === 0 && this.inv && slot >= 0 && slot < this.inv.length) { this.inv[slot] = it; this.emit('inventory', this.inv) }
      else {
        const ws = this.window && this.window.id === w ? this.window.slots : null
        if (ws && slot >= 0 && slot < ws.length) {
          ws[slot] = it
          const top = ws.length - 36
          if (this.inv && top >= 0 && slot >= top) { this.inv[9 + slot - top] = it; this.emit('inventory', this.inv) }
        }
        this.emit('windowSlot', w, slot, it)
      }
    },
    container_close() { this.window = null; this.emit('windowClose') },
    // ของบนเมาส์
    set_cursor_item(r) { if (!this.o.items) return; try { this.cursor = I.readSlot(r, this.o.version) } catch (e) { this.itemErr(e, 'เมาส์'); return } this.emit('inventory', this.inv) },
    // อัปเดตช่องกระเป๋าตัวเองตอนไม่มีหน้าต่าง (เลขช่องแบบกระเป๋า: 0-8 แถบด่วน, 9-35 กระเป๋า, 36-39 เกราะ เท้า→หัว, 40 มือรอง)
    set_player_inventory(r) {
      if (!this.o.items || !this.inv) return
      const k = r.vi(); let it
      try { it = I.readSlot(r, this.o.version) } catch (e) { this.itemErr(e, 'ช่อง ' + k); return }
      const w = k <= 8 ? 36 + k : k <= 35 ? k : k <= 39 ? 44 - k : k === 40 ? 45 : -1
      if (w >= 0 && w < this.inv.length) { this.inv[w] = it; this.emit('inventory', this.inv) }
    },
    // ---------- สกอร์บอร์ด / แท็บ / ข้อความกลางจอ / บอสบาร์ (ส่งต่อในรูปแบบเดียวกับโหมดปกติ) ----------
    set_objective(r) {
      const name = r.str(), action = r.i8()
      const d = { name, action }
      if (action === 0 || action === 2) { d.displayText = r.anonNbt(); d.type = r.vi(); if (r.bool()) Object.assign(d, numFmt(r)) }
      this.emit('board', 'scoreboard_objective', d)
    },
    set_display_objective(r) { this.emit('board', 'scoreboard_display_objective', { position: r.vi(), name: r.str() }) },
    set_score(r) {
      const d = { itemName: r.str(), scoreName: r.str(), value: r.vi(), action: 0 }
      d.display_name = r.bool() ? r.anonNbt() : null
      if (r.bool()) Object.assign(d, numFmt(r))
      this.emit('board', 'scoreboard_score', d)
    },
    reset_score(r) { const entity = r.str(); const obj = r.bool() ? r.str() : null; this.emit('board', 'reset_score', { entity_name: entity, objective_name: obj }) },
    set_player_team(r) {
      const team = r.str(), mode = r.i8()
      const d = { team, mode }
      if (mode === 0 || mode === 2) {
        d.name = r.anonNbt(); d.prefix = r.anonNbt(); d.suffix = r.anonNbt()
        d.nameTagVisibility = r.vi(); d.collisionRule = r.vi(); d.formatting = r.bool() ? r.vi() : null; d.flags = r.i8()
      }
      if (mode === 0 || mode === 3 || mode === 4) { const n = r.vi(); d.players = []; for (let i = 0; i < n; i++) d.players.push(r.str()) }
      this.emit('board', 'teams', d)
    },
    tab_list(r) { this.emit('board', 'playerlist_header', { header: r.anonNbt(), footer: r.anonNbt() }) },
    set_action_bar_text(r) { this.emit('board', 'action_bar', { text: r.anonNbt() }) },
    set_title_text(r) { this.emit('board', 'set_title_text', { text: r.anonNbt() }) },
    set_subtitle_text(r) { this.emit('board', 'set_title_subtitle', { text: r.anonNbt() }) },
    boss_event(r) {
      const id = r.uuid(), action = r.vi(), d = { entityUUID: id, action }
      if (action === 0) { d.title = r.anonNbt() } else if (action === 3) d.title = r.anonNbt()
      this.emit('board', 'boss_bar', d)
    },
    // ---------- รายชื่อผู้เล่น (Tab): ชื่อ / ping / โหมดเกม ----------
    // 26.3: ชุดการกระทำ (1 ไบต์) → รายการ (uuid + ข้อมูลตามการกระทำที่ติ๊ก เรียงตามลำดับ)
    player_info_update(r) {
      const acts = r.u8(); const n = r.vi()
      this.players = this.players || new Map()
      for (let i = 0; i < n; i++) {
        const id = r.uuid().toString('hex')
        const p = this.players.get(id) || { uuid: id, name: '', ping: 0, gm: 0, listed: true }
        if (acts & 1) { p.name = r.str(); const k = r.vi(); for (let j = 0; j < k; j++) { r.str(); r.str(); if (r.bool()) r.str() } }
        if (acts & 2) { if (r.bool()) { r.uuid(); r.vl(); r.bytes(r.vi()); r.bytes(r.vi()) } }
        if (acts & 4) p.gm = r.vi()
        if (acts & 8) p.listed = r.bool()
        if (acts & 16) p.ping = r.vi()
        if (acts & 32) { p.display = r.bool() ? r.anonNbt() : null }
        if (acts & 64) r.vi()
        if (acts & 128) r.bool()
        if (this.players.size < 3000 || this.players.has(id)) this.players.set(id, p)
      }
      this.emit('players')
    },
    player_info_remove(r) { if (!this.players) return; const n = r.vi(); for (let i = 0; i < n; i++) this.players.delete(r.uuid().toString('hex')); this.emit('players') },
    set_held_slot(r) { this.held = r.vi(); this.emit('held', this.held) },
    resource_pack_push(r) { const id = r.uuid(); this.send('resource_pack', id, P.varint(3)); this.send('resource_pack', id, P.varint(4)); this.send('resource_pack', id, P.varint(0)); this.log('sys', 'ตอบรับ resource pack ของเซิร์ฟแล้ว') },
    // ---------- เอนทิตีรอบตัว (ม็อบ/ผู้เล่น/NPC): เลข ชนิด ตำแหน่ง เลือด ----------
    add_entity(r) {
      const id = r.vi(); const uuid = r.uuid().toString('hex'); const type = r.vi()
      const x = r.f64(), y = r.f64(), z = r.f64()
      this.ents = this.ents || new Map()
      if (this.ents.size < 3000) { const e = { id, uuid, type, x, y, z, health: null, at: Date.now() }; this.ents.set(id, e); this.emit('entitySpawn', e) }
    },
    remove_entities(r) {
      if (!this.ents) return
      const n = r.vi()
      for (let i = 0; i < n; i++) { const id = r.vi(); const e = this.ents.get(id); if (e) { this.ents.delete(id); this.emit('entityGone', e) } }
    },
    // ขยับ (26.3): เลข · ค่ารวม (บิต 0 = ยืนบนพื้น, ที่เหลือ = จำนวนก้าว) · ก้าวละ (tick, dx, dy, dz) หรือก้าวเดียว (dx, dy, dz) · หน่วย 1/4096 บล็อก
    move_entity_pos(r) { this.entMove(r, false) },
    move_entity_pos_rot(r) { this.entMove(r, true) },
    // ตำแหน่งจริงจากเซิร์ฟ: เลข · เส้นทาง (0 = จุดเดียว xyz / 1 = หลายจุด [xyz + tick]) · หันซ้ายขวา · ก้ม · บนพื้น
    entity_position_sync(r) {
      const id = r.vi(); const e = this.ents && this.ents.get(id)
      const kind = r.vi()
      let p = null
      if (kind === 0) p = [r.f64(), r.f64(), r.f64()]
      else { const n = r.vi(); for (let i = 0; i < n; i++) { p = [r.f64(), r.f64(), r.f64()]; r.vi() } }
      if (e && p) { e.x = p[0]; e.y = p[1]; e.z = p[2] }
    },
    teleport_entity(r) { const id = r.vi(); const e = this.ents && this.ents.get(id); if (e) { e.x = r.f64(); e.y = r.f64(); e.z = r.f64() } },
    // ข้อมูลเอนทิตี: ต้องการแค่เลือด (ช่อง 9 ของสิ่งมีชีวิต) · อ่านตามลำดับ หยุดเมื่อเจอชนิดที่ไม่จำเป็นต้องอ่าน
    set_entity_data(r) {
      const id = r.vi(); const e = this.ents && this.ents.get(id)
      if (!e) return
      for (;;) {
        const idx = r.u8(); if (idx === 0xff) break
        const t = r.vi()
        if (idx === 9 && t === 3) { const h = r.f32(); const was = e.health; e.health = h; if (h <= 0 && !(was <= 0)) this.emit('entityDead', e); break }
        if (!skipData(r, t, this.o.version)) break
        if (idx > 9) break
      }
    },
    hurt_animation(r) { const e = this.ents && this.ents.get(r.vi()); if (e) this.emit('entityHurt', e) },
    damage_event(r) { const e = this.ents && this.ents.get(r.vi()); if (e) this.emit('entityHurt', e) },
    entity_event(r) {
      const id = r.i32(), st = r.i8()
      this.emit('entityStatus', id, st)
      const e = this.ents && this.ents.get(id)
      if (e && st === 3) this.emit('entityDead', e)   // 3 = ตาย
    },
    disconnect(r) { const m = P.plain(r.anonNbt()); this.endReason = 'ถูกเตะ: ' + m; this.emit('kick', m) },
    start_configuration() { this.send('configuration_acknowledged'); this.state = 'configuration'; this.loaded = false; this.waitLoad = 0; if (this.phys) this.phys.stop(); this.window = null; this.ents = new Map(); this.emit('worldChange', 'config') }
  }
}

module.exports = { LiteBot, VERSIONS }