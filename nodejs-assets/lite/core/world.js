
'use strict'
// แผนที่แบบเบา: เก็บเฉพาะชังก์ใกล้ตัวบอท (3x3) และอ่านแค่เลขบล็อก (ไม่เก็บไบโอม แสง เอนทิตีบล็อก)
// ใช้สำหรับหาว่าบล็อกไหนชน เพื่อคำนวณฟิสิกส์
const fs = require('fs')
const path = require('path')
const P = require('./proto')

let SHAPES = null   // { tab: Uint16Array(state → shape), shapes: [[x0,y0,z0,x1,y1,z1], ...] }
function shapes(ver) {
  if (SHAPES) return SHAPES
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'packets', ver + '-shapes.json'), 'utf8'))
  const tab = new Uint16Array(j.states)
  let at = 0
  for (let i = 0; i < j.rle.length; i += 2) { tab.fill(j.rle[i], at, at + j.rle[i + 1]); at += j.rle[i + 1] }
  SHAPES = { tab, shapes: j.shapes }
  return SHAPES
}

const KEEP = 3   // เก็บชังก์รอบตัวรัศมี 3 (เท่าที่เซิร์ฟส่งมาตอนตั้งระยะมองเห็น 2) — เดินไกลแล้วยังมีแผนที่ครบ ไม่ชนกำแพงล่องหน

class World {
  constructor(ver) {
    this.S = shapes(ver)
    this.cols = new Map()       // "cx,cz" → Array(sections) of Uint16Array(4096) | number(ค่าเดียวทั้ง section)
    this.minY = -64; this.height = 384
    this.dims = []              // dimension_type จาก registry: [{minY,height}]
    this.center = null
  }
  setDimension(idx) {
    const d = this.dims[idx]
    if (d) { this.minY = d.minY; this.height = d.height }
    this.cols.clear()
  }
  near(cx, cz) { return !this.center || (Math.abs(cx - this.center[0]) <= KEEP && Math.abs(cz - this.center[1]) <= KEEP) }
  setCenter(x, z) {
    const cx = Math.floor(x) >> 4, cz = Math.floor(z) >> 4
    if (this.center && this.center[0] === cx && this.center[1] === cz) return
    this.center = [cx, cz]
    for (const k of this.cols.keys()) { const [a, b] = k.split(',').map(Number); if (!this.near(a, b)) this.cols.delete(k) }
  }
  has(x, z) { return this.cols.has((Math.floor(x) >> 4) + ',' + (Math.floor(z) >> 4)) }

  // แพ็กเก็ตชังก์: x, z, heightmaps, ข้อมูลบล็อก...
  readChunk(r) {
    const cx = r.i32(), cz = r.i32()
    if (!this.near(cx, cz)) return false
    const hm = r.vi(); for (let i = 0; i < hm; i++) { r.vi(); const n = r.vi(); r.i += n * 8 }
    const len = r.vi()
    const d = new P.Reader(r.b, r.i)
    const end = r.i + len
    const n = this.height >> 4
    const secs = new Array(n)
    for (let s = 0; s < n && d.i < end; s++) {
      d.i16(); d.i16()   // จำนวนบล็อกตัน, จำนวนของเหลว (26.1+)
      secs[s] = readContainer(d, 4096, 8)
      readContainer(d, 64, 3, true)   // ไบโอม: อ่านข้าม
    }
    this.cols.set(cx + ',' + cz, secs)
    return true
  }
  unload(cx, cz) { this.cols.delete(cx + ',' + cz) }
  setBlock(x, y, z, state) {
    const col = this.cols.get((x >> 4) + ',' + (z >> 4)); if (!col) return
    const s = (y - this.minY) >> 4; if (s < 0 || s >= col.length) return
    let sec = col[s]
    if (typeof sec === 'number') { if (sec === state) return; const a = new Uint16Array(4096); a.fill(sec); sec = col[s] = a }
    if (!sec) return
    sec[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)] = state
  }
  state(x, y, z) {
    const col = this.cols.get((x >> 4) + ',' + (z >> 4)); if (!col) return -1
    const s = (y - this.minY) >> 4; if (s < 0 || s >= col.length) return 0
    const sec = col[s]
    if (sec === undefined) return 0
    if (typeof sec === 'number') return sec
    return sec[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)]
  }
  // กล่องชนของบล็อกตรงพิกัดนั้น (พิกัดโลก) · ชังก์ยังไม่มา = ถือเป็นบล็อกตัน (กันตกทะลุ)
  boxes(x, y, z, out) {
    const st = this.state(x, y, z)
    const list = st < 0 ? FULL : this.S.shapes[this.S.tab[st] || 0]
    for (const b of list) out.push([x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]])
  }
  isLoadedAt(x, z) { return this.has(x, z) }
}
const FULL = [[0, 0, 0, 1, 1, 1]]

// paletted container (1.21.5+: ไม่มีตัวบอกความยาวข้อมูล คำนวณเอง)
function readContainer(d, size, maxIndirect, skip) {
  const bits = d.u8()
  if (bits === 0) { const v = d.vi(); return skip ? null : v }
  let pal = null
  if (bits <= maxIndirect) { const n = d.vi(); pal = new Array(n); for (let i = 0; i < n; i++) pal[i] = d.vi() }
  const per = Math.floor(64 / bits)
  const longs = Math.ceil(size / per)
  if (skip) { d.i += longs * 8; return null }
  const out = new Uint16Array(size)
  const mask = (1 << bits) - 1
  let k = 0
  for (let l = 0; l < longs && k < size; l++) {
    const hi = d.b.readUInt32BE(d.i), lo = d.b.readUInt32BE(d.i + 4); d.i += 8
    for (let j = 0, o = 0; j < per && k < size; j++, o += bits) {
      let idx
      if (o + bits <= 32) idx = (lo >>> o) & mask
      else if (o >= 32) idx = (hi >>> (o - 32)) & mask
      else idx = ((lo >>> o) | (hi << (32 - o))) & mask
      out[k++] = pal ? (pal[idx] || 0) : idx
    }
  }
  return out
}

module.exports = { World }