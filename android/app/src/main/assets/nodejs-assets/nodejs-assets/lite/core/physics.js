
'use strict'
// ฟิสิกส์ผู้เล่นตามเกมจริง (แรงโน้มถ่วง แรงต้าน การชนบล็อก ขึ้นขั้น) + ส่งตำแหน่งแบบตัวเกม
// ทำงานติ๊กละ 50 มิลลิวินาที เฉพาะตอนเปิดใช้ (ใช้กับเซิร์ฟที่แอดมินอนุญาต และตอนเดิน)
const P = require('./proto')

const G = 0.08, DRAG_Y = 0.98, AIR = 0.91, GROUND_FRICTION = 0.6 * 0.91
const W = 0.3, H = 1.8, STEP = 0.6, EPS = 1e-7

class Physics {
  constructor(bot, world) {
    this.bot = bot; this.w = world
    this.vel = { x: 0, y: 0, z: 0 }
    this.onGround = false; this.hColl = false
    this.last = null; this.reminder = 0
    this.lastGround = false; this.lastHColl = false
    this.lastYaw = null; this.lastPitch = null
    this.input = { x: 0, z: 0 }
    // ปุ่มเดินแบบตัวเกม: เดินหน้า (ตามทิศที่หัน) + กระโดด · ใช้ตอนเดินหา NPC
    this.ctl = { forward: false, jump: false, side: 0 }
    this.sentInput = 0
    this.timer = null
  }
  start() { if (!this.timer) this.timer = setInterval(() => this.tick(), 50) }
  stop() { clearInterval(this.timer); this.timer = null }

  // เซิร์ฟเวอร์ย้ายตำแหน่ง: ตั้งค่าใหม่ทั้งหมด แล้วถือว่าตำแหน่งนี้ส่งไปแล้ว (ส่ง PosRot ไปใน client แล้ว)
  teleported(vel) {
    const p = this.bot.pos
    if (vel) this.vel = vel
    this.last = { x: p.x, y: p.y, z: p.z }
    this.lastYaw = this.bot.yaw; this.lastPitch = this.bot.pitch
    this.reminder = 0
    this.lastGround = false; this.lastHColl = false
  }

  tick() {
    const b = this.bot
    if (b.state !== 'play' || !b.pos) return
    const p = b.pos
    this.w.setCenter(p.x, p.z)
    // รอแผนที่ใต้ตัวโหลดก่อน แล้วค่อยบอกเซิร์ฟเวอร์ว่าพร้อม (เหมือนตัวเกม · รอไม่เกิน 3 วินาที)
    if (!b.loaded && b.waitLoad && (this.w.isLoadedAt(p.x, p.z) || Date.now() - b.waitLoad > 3000)) {
      b.loaded = true; b.waitLoad = 0; b.send('player_loaded'); b.emit('ready')
    }
    if (this.w.isLoadedAt(p.x, p.z) && b.loaded) {
      for (const k of ['x', 'y', 'z']) if (Math.abs(this.vel[k]) < 0.003) this.vel[k] = 0
      // กระโดด (ตัวเกม: ตั้งความเร็วขึ้น 0.42 ก่อนเคลื่อนที่)
      if (this.ctl.jump && this.onGround) this.vel.y = 0.42
      // เดินหน้า: ตัวเกมคูณปุ่ม 0.98 × ความเร็วเดิน 0.1 บนพื้น (0.02 กลางอากาศ) ตามทิศที่หัน
      if (this.ctl.forward) {
        const a = 0.98 * (this.onGround ? 0.1 : 0.02), r = b.yaw * Math.PI / 180
        this.vel.x += -Math.sin(r) * a; this.vel.z += Math.cos(r) * a
      }
      // ก้าวข้าง (ซ้าย = 1 / ขวา = -1) ใช้หลบสิ่งกีดขวาง
      if (this.ctl.side) {
        const a = 0.98 * (this.onGround ? 0.1 : 0.02) * this.ctl.side, r = b.yaw * Math.PI / 180
        this.vel.x += Math.cos(r) * a; this.vel.z += Math.sin(r) * a
      }
      this.vel.x += this.input.x; this.vel.z += this.input.z
      const mv = this.move(this.vel.x, this.vel.y, this.vel.z)
      const f = this.onGround ? GROUND_FRICTION : AIR
      this.vel = { x: mv.x * f, y: (mv.y - G) * DRAG_Y, z: mv.z * f }
      // บอกเซิร์ฟว่ากดปุ่มอะไรอยู่ (ตัวเกมส่งเมื่อเปลี่ยน): เดินหน้า=1 กระโดด=16
      const inp = (this.ctl.forward ? 1 : 0) | (this.ctl.side > 0 ? 4 : 0) | (this.ctl.side < 0 ? 8 : 0) | (this.ctl.jump ? 16 : 0) | (this.ctl.sneak ? 32 : 0)
      if (inp !== this.sentInput) { this.sentInput = inp; b.send('player_input', P.u8(inp)) }
      this.send()
    }
    b.send('client_tick_end')
  }

  // เคลื่อนที่พร้อมชนบล็อก คืนความเร็วหลังชน
  move(dx, dy, dz) {
    const p = this.bot.pos
    const wantX = dx, wantY = dy, wantZ = dz
    let bb = [p.x - W, p.y, p.z - W, p.x + W, p.y + H, p.z + W]
    const boxes = this.collect(bb, dx, dy, dz)
    let r = slide(bb, boxes, dx, dy, dz)
    // ขึ้นขั้น (บันได/พื้นครึ่ง) เมื่ออยู่บนพื้นแล้วชนด้านข้าง
    const hit = r.x !== wantX || r.z !== wantZ
    if (hit && (this.onGround || (wantY !== r.y && wantY < 0))) {
      const up = slide(bb, this.collect(bb, dx, STEP, dz), 0, STEP, 0)
      const bb2 = off(bb, 0, up.y, 0)
      const side = slide(bb2, this.collect(bb2, dx, 0, dz), dx, 0, dz)
      const bb3 = off(bb2, side.x, 0, side.z)
      const down = slide(bb3, this.collect(bb3, 0, -up.y + (wantY < 0 ? wantY : 0), 0), 0, -up.y + (wantY < 0 ? wantY : 0), 0)
      if (side.x * side.x + side.z * side.z > r.x * r.x + r.z * r.z + EPS) r = { x: side.x, y: up.y + down.y, z: side.z }
    }
    p.x += r.x; p.y += r.y; p.z += r.z
    const vColl = wantY !== r.y
    this.onGround = vColl && wantY < 0
    this.hColl = wantX !== r.x || wantZ !== r.z
    return { x: wantX !== r.x ? 0 : wantX, y: vColl ? 0 : wantY, z: wantZ !== r.z ? 0 : wantZ }
  }

  collect(bb, dx, dy, dz) {
    const x0 = Math.floor(Math.min(bb[0], bb[0] + dx) - 1), x1 = Math.floor(Math.max(bb[3], bb[3] + dx) + 1)
    const y0 = Math.floor(Math.min(bb[1], bb[1] + dy) - 1), y1 = Math.floor(Math.max(bb[4], bb[4] + dy) + 1)
    const z0 = Math.floor(Math.min(bb[2], bb[2] + dz) - 1), z1 = Math.floor(Math.max(bb[5], bb[5] + dz) + 1)
    const out = []
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) this.w.boxes(x, y, z, out)
    return out
  }

  // ส่งตำแหน่งแบบตัวเกม: ขยับเกินเล็กน้อยหรือครบ 20 ติ๊ก → ส่งตำแหน่ง · หันหน้า → ส่งมุม · สถานะยืนพื้นเปลี่ยน → ส่งสถานะ
  send() {
    const b = this.bot, p = b.pos
    const flags = P.u8((this.onGround ? 1 : 0) | (this.hColl ? 2 : 0))
    const l = this.last || p
    const d2 = (p.x - l.x) ** 2 + (p.y - l.y) ** 2 + (p.z - l.z) ** 2
    const moved = d2 > 4e-8 || ++this.reminder >= 20
    const rot = b.yaw !== this.lastYaw || b.pitch !== this.lastPitch
    if (moved || rot) b.note('  ↳ ส่ง y=' + p.y.toFixed(4) + ' ground=' + (this.onGround ? 1 : 0))
    if (moved && rot) b.send('move_player_pos_rot', P.f64(p.x), P.f64(p.y), P.f64(p.z), P.f32(b.yaw), P.f32(b.pitch), flags)
    else if (moved) b.send('move_player_pos', P.f64(p.x), P.f64(p.y), P.f64(p.z), flags)
    else if (rot) b.send('move_player_rot', P.f32(b.yaw), P.f32(b.pitch), flags)
    else if (this.onGround !== this.lastGround || this.hColl !== this.lastHColl) b.send('move_player_status_only', flags)
    if (moved) { this.last = { x: p.x, y: p.y, z: p.z }; this.reminder = 0 }
    if (rot) { this.lastYaw = b.yaw; this.lastPitch = b.pitch }
    this.lastGround = this.onGround; this.lastHColl = this.hColl
  }
}

function off(bb, x, y, z) { return [bb[0] + x, bb[1] + y, bb[2] + z, bb[3] + x, bb[4] + y, bb[5] + z] }
// เลื่อนกล่องตัวผู้เล่นทีละแกน (y ก่อน แล้วแกนที่ขยับมากกว่า) หยุดเมื่อชนกล่องบล็อก
function slide(bb, boxes, dx, dy, dz) {
  let b = bb
  dy = clip(b, boxes, 1, dy); b = off(b, 0, dy, 0)
  if (Math.abs(dx) < Math.abs(dz)) { dz = clip(b, boxes, 2, dz); b = off(b, 0, 0, dz); dx = clip(b, boxes, 0, dx) }
  else { dx = clip(b, boxes, 0, dx); b = off(b, dx, 0, 0); dz = clip(b, boxes, 2, dz) }
  return { x: dx, y: dy, z: dz }
}
function clip(bb, boxes, ax, d) {
  if (d === 0) return 0
  const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3
  for (const o of boxes) {
    if (o[a1 + 3] <= bb[a1] + EPS || o[a1] >= bb[a1 + 3] - EPS) continue
    if (o[a2 + 3] <= bb[a2] + EPS || o[a2] >= bb[a2 + 3] - EPS) continue
    if (d > 0 && o[ax] >= bb[ax + 3] - EPS) { const m = o[ax] - bb[ax + 3]; if (m < d) d = m }
    else if (d < 0 && o[ax + 3] <= bb[ax] + EPS) { const m = o[ax + 3] - bb[ax]; if (m > d) d = m }
  }
  return d
}

module.exports = { Physics }