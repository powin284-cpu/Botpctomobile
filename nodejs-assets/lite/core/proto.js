
'use strict'
// ตัวอ่าน/เขียนแพ็กเก็ต Minecraft แบบเบา (ไม่มีไลบรารีภายนอก)
// เขียนเฉพาะชนิดข้อมูลที่บอทใช้จริง เพื่อกินซีพียูและแรมให้น้อยที่สุด

function varint(n) {
  const o = []
  n = n >>> 0
  do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; o.push(b) } while (n)
  return Buffer.from(o)
}
function varintLen(n) { n = n >>> 0; let l = 1; while (n >= 0x80) { n >>>= 7; l++ } return l }
// สตริงใน NBT ของ Java เป็น "modified UTF-8": ตัวอักษรนอก BMP (อีโมจิ/ไอคอนของรีซอร์สแพ็ก) เก็บเป็นคู่ surrogate คู่ละ 3 ไบต์ และ \0 เป็น C0 80
function mutf8(b, s, e) {
  let ascii = true; for (let i = s; i < e; i++) if (b[i] >= 0x80) { ascii = false; break }
  if (ascii) return b.toString('latin1', s, e)
  let out = ''
  for (let i = s; i < e;) {
    const c = b[i]
    if (c < 0x80) { out += String.fromCharCode(c); i++ } else if ((c & 0xe0) === 0xc0) { out += String.fromCharCode(((c & 0x1f) << 6) | (b[i + 1] & 0x3f)); i += 2 } else if ((c & 0xf0) === 0xe0) { out += String.fromCharCode(((c & 0x0f) << 12) | ((b[i + 1] & 0x3f) << 6) | (b[i + 2] & 0x3f)); i += 3 } else { out += '\ufffd'; i++ }
  }
  return out
}
function mutf8Enc(str) {
  const a = []
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    if (c >= 1 && c < 0x80) a.push(c)
    else if (c < 0x800) a.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
    else a.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
  }
  return Buffer.from(a)
}
function str(s) { const b = Buffer.from(String(s), 'utf8'); return Buffer.concat([varint(b.length), b]) }
function u16(n) { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b }
function i16(n) { const b = Buffer.alloc(2); b.writeInt16BE(n); return b }
function i32(n) { const b = Buffer.alloc(4); b.writeInt32BE(n); return b }
function i64(n) { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(n)); return b }
function f32(n) { const b = Buffer.alloc(4); b.writeFloatBE(n); return b }
function f64(n) { const b = Buffer.alloc(8); b.writeDoubleBE(n); return b }
function bool(v) { return Buffer.from([v ? 1 : 0]) }
function u8(n) { return Buffer.from([n & 0xff]) }
function i8(n) { const b = Buffer.alloc(1); b.writeInt8(n); return b }
// UUID แบบผู้เล่นออฟไลน์ (เหมือนเซิร์ฟเวอร์คำนวณ: md5 ของ "OfflinePlayer:ชื่อ" แล้วตั้งเป็นเวอร์ชัน 3)
function offlineUuid(name) {
  const h = require('crypto').createHash('md5').update('OfflinePlayer:' + name).digest()
  h[6] = (h[6] & 0x0f) | 0x30
  h[8] = (h[8] & 0x3f) | 0x80
  return h
}

class Reader {
  constructor(buf, at) { this.b = buf; this.i = at || 0 }
  left() { return this.b.length - this.i }
  vi() {
    let r = 0, s = 0, x
    do {
      if (this.i >= this.b.length) throw new Error('varint เกินขอบ')
      x = this.b[this.i++]; r |= (x & 0x7f) << s; s += 7
      if (s > 35) throw new Error('varint ยาวเกิน')
    } while (x & 0x80)
    return r
  }
  vl() { let v = 0n, s = 0n, b; do { b = this.b[this.i++]; v |= BigInt(b & 0x7f) << s; s += 7n } while (b & 0x80); return v }
  i8() { const v = this.b.readInt8(this.i); this.i += 1; return v }
  u8() { return this.b[this.i++] }
  bool() { return this.b[this.i++] !== 0 }
  i16() { const v = this.b.readInt16BE(this.i); this.i += 2; return v }
  i32() { const v = this.b.readInt32BE(this.i); this.i += 4; return v }
  i64raw() { const v = this.b.subarray(this.i, this.i + 8); this.i += 8; return v }
  f32() { const v = this.b.readFloatBE(this.i); this.i += 4; return v }
  f64() { const v = this.b.readDoubleBE(this.i); this.i += 8; return v }
  bytes(n) { const v = this.b.subarray(this.i, this.i + n); this.i += n; return v }
  str() { const n = this.vi(); const v = this.b.toString('utf8', this.i, this.i + n); this.i += n; return v }
  uuid() { return this.bytes(16) }
  // NBT แบบเครือข่าย (ไม่มีชื่อที่ราก) → ค่า JS ธรรมดา
  anonNbt() { const t = this.u8(); if (t === 0) return null; return this.nbtPayload(t) }
  // NBT แบบเก็บชนิดไว้ (ใช้กับหน้าต่าง Dialog: ต้องส่งข้อมูลปุ่มกลับไปแบบชนิดเดิมทุกตัว) → { t, v }
  anonNbtT() { const t = this.u8(); if (t === 0) return null; return this.nbtT(t) }
  nbtT(t) {
    switch (t) {
      case 1: { const v = this.b.readInt8(this.i); this.i += 1; return { t, v } }
      case 2: return { t, v: this.i16() }
      case 3: return { t, v: this.i32() }
      case 4: return { t, v: this.i64raw() }
      case 5: return { t, v: this.f32() }
      case 6: return { t, v: this.f64() }
      case 7: { const n = this.i32(); return { t, v: this.bytes(n) } }
      case 8: { const n = this.b.readUInt16BE(this.i); this.i += 2; const v = mutf8(this.b, this.i, this.i + n); this.i += n; return { t, v } }
      case 9: { const et = this.u8(); const n = this.i32(); const a = []; for (let k = 0; k < n; k++) a.push(this.nbtT(et)); return { t, et, v: a } }
      case 10: { const o = {}; for (;;) { const ct = this.u8(); if (ct === 0) return { t, v: o }; const nl = this.b.readUInt16BE(this.i); this.i += 2; const name = mutf8(this.b, this.i, this.i + nl); this.i += nl; o[name] = this.nbtT(ct) } }
      case 11: { const n = this.i32(); const a = []; for (let k = 0; k < n; k++) a.push(this.i32()); return { t, v: a } }
      case 12: { const n = this.i32(); return { t, v: this.bytes(n * 8) } }
      default: throw new Error('NBT ชนิดไม่รู้จัก ' + t)
    }
  }
  nbtPayload(t) {
    switch (t) {
      case 1: { const v = this.b.readInt8(this.i); this.i += 1; return v }
      case 2: return this.i16()
      case 3: return this.i32()
      case 4: this.i += 8; return 0
      case 5: return this.f32()
      case 6: return this.f64()
      case 7: { const n = this.i32(); this.i += n; return null }
      case 8: { const n = this.b.readUInt16BE(this.i); this.i += 2; const v = mutf8(this.b, this.i, this.i + n); this.i += n; return v }
      case 9: { const et = this.u8(); const n = this.i32(); const a = []; for (let k = 0; k < n; k++) a.push(this.nbtPayload(et)); return a }
      case 10: {
        const o = {}
        for (;;) {
          const ct = this.u8(); if (ct === 0) return o
          const nl = this.b.readUInt16BE(this.i); this.i += 2
          const name = mutf8(this.b, this.i, this.i + nl); this.i += nl
          o[name] = this.nbtPayload(ct)
        }
      }
      case 11: { const n = this.i32(); this.i += n * 4; return null }
      case 12: { const n = this.i32(); this.i += n * 8; return null }
      default: throw new Error('NBT ชนิดไม่รู้จัก ' + t)
    }
  }
}

// NBT แบบมีชนิด → ค่า JS ธรรมดา (เหมือน anonNbt)
function nbtPlain(n) {
  if (!n) return null
  if (n.t === 10) { const o = {}; for (const k in n.v) o[k] = nbtPlain(n.v[k]); return o }
  if (n.t === 9) return n.v.map(nbtPlain)
  if (n.t === 4 || n.t === 7 || n.t === 12) return null
  return n.v
}
// เขียน NBT แบบมีชนิด (ไม่มีชื่อที่ราก) · null = แท็ก END
function nbtWrite(n) {
  if (!n) return Buffer.from([0])
  return Buffer.concat([Buffer.from([n.t]), nbtBody(n)])
}
function nbtBody(n) {
  const v = n.v
  switch (n.t) {
    case 1: return i8(v)
    case 2: return i16(v)
    case 3: return i32(v)
    case 4: return Buffer.isBuffer(v) ? v : i64(v)
    case 5: return f32(v)
    case 6: return f64(v)
    case 7: return Buffer.concat([i32(v.length), v])
    case 8: { const b = mutf8Enc(String(v)); return Buffer.concat([u16(b.length), b]) }
    case 9: return Buffer.concat([Buffer.from([v.length ? (n.et || v[0].t) : (n.et || 0)]), i32(v.length)].concat(v.map(nbtBody)))
    case 10: { const parts = []; for (const k in v) { const kb = mutf8Enc(k); parts.push(Buffer.from([v[k].t]), u16(kb.length), kb, nbtBody(v[k])) } parts.push(Buffer.from([0])); return Buffer.concat(parts) }
    case 11: return Buffer.concat([i32(v.length)].concat(v.map(i32)))
    case 12: return Buffer.concat([i32(v.length / 8), v])
  }
  throw new Error('เขียน NBT ชนิด ' + n.t + ' ไม่ได้')
}

// ข้อความแชต (text component) → ข้อความธรรมดา
function plain(c) {
  if (c === null || c === undefined) return ''
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(plain).join('')
  if (typeof c !== 'object') return String(c)
  let t = ''
  if (typeof c.text === 'string') t += c.text
  else if (c[''] !== undefined) t += plain(c[''])
  else if (typeof c.translate === 'string') {
    const args = Array.isArray(c.with) ? c.with.map(plain) : []
    let k = 0
    const base = TR[c.translate] || (typeof c.fallback === 'string' ? c.fallback : (args.length ? c.translate + ' ' + args.join(' ') : c.translate))
    t += base.replace(/%(\d+\$)?s/g, (m, n) => (n ? args[parseInt(n, 10) - 1] : args[k++]) || '')
  }
  if (Array.isArray(c.extra)) t += c.extra.map(plain).join('')
  return t
}
const TR = {
  'chat.type.text': '<%s> %s', 'chat.type.announcement': '[%s] %s', 'chat.type.emote': '* %s %s',
  'multiplayer.player.joined': '%s เข้าเกม', 'multiplayer.player.left': '%s ออกจากเกม',
  'multiplayer.disconnect.kicked': 'ถูกเตะออกจากเซิร์ฟเวอร์', 'disconnect.timeout': 'หมดเวลาเชื่อมต่อ'
}

module.exports = { varint, varintLen, str, u16, i16, i32, i64, f32, f64, bool, u8, i8, offlineUuid, Reader, plain, nbtPlain, nbtWrite }