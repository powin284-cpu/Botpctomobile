
'use strict'
// อ่านไอเท็ม (ItemStack) แบบเครือข่ายของ 26.3
// รูปแบบ: จำนวน (varint) → ถ้า > 0: ชนิดไอเท็ม (varint) + ข้อมูลแนบที่เพิ่ม (n) + ที่ลบ (m)
// ข้อมูลแนบแต่ละชิ้นไม่มีตัวบอกความยาว → ต้องอ่านถูกทุกชนิด ไม่งั้นช่องถัดไปเพี้ยนหมด
// อ่านชนิดไหนไม่ได้ → โยน UnknownComponent (ให้ผู้เรียกหยุดอ่านแพ็กเก็ตนั้น แล้วจดลง log)
// ที่มา: ไฟล์เกม 26.3 (ดู lite/notes/26.3-components*.txt)

class UnknownComponent extends Error {
  constructor(id, name) { super('ยังอ่านข้อมูลไอเท็มชนิด ' + (name || '#' + id) + ' ไม่ได้'); this.compId = id; this.compName = name }
}

// ---------- ตัวอ่านพื้นฐาน ----------
const R = {
  varint: (r) => r.vi(),
  int: (r) => r.i32(),
  float: (r) => r.f32(),
  bool: (r) => r.bool(),
  unit: () => true,
  str: (r) => r.str(),
  id: (r) => r.str(),                 // Identifier = ข้อความ เช่น "minecraft:diamond"
  text: (r) => r.anonNbt(),           // ข้อความแบบ Component (NBT ไม่มีชื่อ)
  nbt: (r) => r.anonNbt(),
  // อ้างอิงของในทะเบียนเกม: เลขลำดับตรงๆ (ไม่มีแบบฝังข้อมูล)
  reg: (r) => r.vi(),
  // อ้างอิงแบบ holder: 0 = ฝังข้อมูลเต็มตามมา · อื่นๆ = เลขลำดับ + 1
  holder: (direct) => (r) => { const v = r.vi(); if (v === 0) return { direct: direct(r) }; return v - 1 },
  // กลุ่มของ (HolderSet): 0 = ชื่อแท็ก (ข้อความ) · n = มีของ n-1 ชิ้น แต่ละชิ้นอ่านด้วย each
  holderSet: (each) => (r) => { const n = r.vi(); if (n === 0) return { tag: r.str() }; const a = []; for (let i = 0; i < n - 1; i++) a.push(each(r)); return a },
  opt: (f) => (r) => r.bool() ? f(r) : null,
  list: (f) => (r) => { const n = r.vi(); const a = []; for (let i = 0; i < n; i++) a.push(f(r)); return a }
}

// ---------- ชนิดย่อยที่ใช้ซ้ำ ----------
const uuid = (r) => r.bytes(16).toString('hex')
// คุณสมบัติโปรไฟล์ (เช่น textures ของหัวผู้เล่น): ชื่อ + ค่า + ลายเซ็น (มีหรือไม่มี)
const props = (r) => { const n = r.vi(); const a = []; for (let i = 0; i < n; i++) { const name = r.str(), value = r.str(); const sig = r.bool() ? r.str() : null; a.push({ name, value, sig }) } return a }
const gameProfile = (r) => ({ id: uuid(r), name: r.str(), props: props(r) })
const partialProfile = (r) => ({ name: R.opt(R.str)(r), id: R.opt(uuid)(r), props: props(r) })
// ข้อความแทนค่าพลังใต้ไอเท็ม: 0 = ปกติ · 1 = ซ่อน · 2 = ข้อความที่กำหนด
const attrDisplay = (r) => { const t = r.vi(); if (t === 2) return { text: R.text(r) }; if (t > 2) throw new Error('ชนิดการแสดงค่าพลังไม่รู้จัก ' + t); return t }

// เสียง: อ้างอิงทะเบียน หรือฝังมาเต็ม (ชื่อเสียง + ระยะได้ยิน มีหรือไม่มี)
const sound = R.holder((r) => ({ id: r.str(), range: R.opt(R.float)(r) }))
// ผลยา 1 อย่าง: ชนิดยา + รายละเอียด (ระดับ, เวลา, แอมเบียนต์, อนุภาค, ไอคอน, ผลซ่อนที่ซ้อนอยู่)
const effDetails = (r) => ({ amp: r.vi(), dur: r.vi(), ambient: r.bool(), particles: r.bool(), icon: r.bool(), hidden: R.opt(effDetails)(r) })
const effect = (r) => ({ id: r.vi(), d: effDetails(r) })
// ผลหลังกิน/ดื่ม (เลขชนิดตามทะเบียน consume_effect_type ของ 26.3)
const consumeEffect = (r) => {
  const t = r.vi()
  switch (t) {
    case 0: return { t: 'apply_effects', effects: R.list(effect)(r), chance: r.f32() }
    case 1: return { t: 'remove_effects', effects: R.holderSet(R.reg)(r) }
    case 2: return { t: 'clear_all_effects' }
    case 3: return { t: 'teleport_randomly', dia: r.f32(), dirParticles: r.bool() }
    case 4: return { t: 'play_sound', sound: sound(r) }
    default: throw new Error('ผลหลังกินชนิดไม่รู้จัก ' + t)
  }
}

const tpl = (r) => readTemplate(r)
// หนังสือ: ข้อความดิบ + ข้อความที่กรองคำหยาบแล้ว (มีหรือไม่มี)
const filt = (f) => (r) => ({ raw: f(r), filtered: R.opt(f)(r) })
const fwExplosion = (r) => ({ shape: r.vi(), colors: R.list(R.int)(r), fade: R.list(R.int)(r), trail: r.bool(), twinkle: r.bool() })
const blockPos = (r) => { const v = r.b.readBigInt64BE(r.i); r.i += 8; return [Number(v >> 38n), Number(BigInt.asIntN(12, v)), Number(BigInt.asIntN(26, v >> 12n))] }
const typedEntity = (r) => ({ type: r.vi(), nbt: R.nbt(r) })

// ตัวเลขที่อาจอ้างค่าจากเซิร์ฟ: true = ค่าคงที่ · false = ชื่อค่าอ้างอิง
const rInt = (r) => r.bool() ? r.i32() : { ref: r.str() }
const rFloat = (r) => r.bool() ? r.f32() : { ref: r.str() }
const kCond = (r) => ({ maxTicks: r.vi(), minSpeed: r.f32(), minRelSpeed: r.f32() })
const optText = R.opt(R.text)
// ข้อมูลแนบ 1 ชิ้นแบบมีชนิดกำกับ (ใช้ในเงื่อนไขบล็อก): ชนิด → ข้อมูลตามชนิดนั้น
function typedComp(r) {
  const k = r.vi(), t = table(CUR), f = t.read[k]
  if (!f) throw new UnknownComponent(k, t.names[k])
  return { type: t.names[k], value: f(r) }
}
// เงื่อนไขบล็อก (โหมดผจญภัย: วางได้บน/ขุดได้)
const blockPredicate = (r) => ({
  blocks: R.opt(R.holderSet(R.reg))(r),
  state: R.opt(R.list((x) => ({ name: x.str(), match: x.bool() ? { exact: x.str() } : { min: R.opt(R.str)(x), max: R.opt(R.str)(x) } })))(r),
  nbt: R.opt(R.nbt)(r),
  exact: R.list(typedComp)(r),
  // ชนิดเงื่อนไข (true = ชนิดเงื่อนไข / false = ชนิดข้อมูลแนบ) + ตัวเงื่อนไขเป็น NBT
  partial: R.list((x) => ({ type: x.bool() ? { pred: x.vi() } : { comp: x.vi() }, value: R.nbt(x) }))(r)
})

// ---------- ข้อมูลแนบแต่ละชนิด (ชื่อ → ตัวอ่าน) ----------
// เลขชนิดมาจากรายงานของเกม (registries.json) ผูกตอนโหลดตามเวอร์ชัน
const C = {
  // ตัวเลข / จริง-เท็จ / ไม่มีข้อมูล
  max_stack_size: R.varint, max_damage: R.varint, damage: R.varint, repair_cost: R.varint, additional_trade_cost: R.varint, map_id: R.varint,
  unbreakable: R.unit, creative_slot_lock: R.unit, glider: R.unit, waxed: R.unit,
  minimum_attack_charge: R.float, potion_duration_scale: R.float,
  enchantment_glint_override: R.bool,
  // ข้อความ
  custom_name: R.text, item_name: R.text,
  // ชื่อทรัพยากร (สกินไอเท็มใช้ item_model)
  item_model: R.id, tooltip_style: R.id, note_block_sound: R.id,
  // ค่าที่เป็นลำดับในรายการ (สี / ความหายาก / สายพันธุ์แบบคงที่)
  rarity: R.varint, map_post_processing: R.varint, dye: R.varint, base_color: R.varint,
  'wolf/collar': R.varint, 'cat/collar': R.varint, 'sheep/color': R.varint, 'shulker/color': R.varint, 'cushion/color': R.varint,
  'tropical_fish/base_color': R.varint, 'tropical_fish/pattern_color': R.varint, 'tropical_fish/pattern': R.varint,
  'axolotl/variant': R.varint, 'mooshroom/variant': R.varint, 'llama/variant': R.varint, 'horse/variant': R.varint,
  'salmon/size': R.varint, 'fox/variant': R.varint, 'parrot/variant': R.varint, 'rabbit/variant': R.varint,
  // สายพันธุ์/เสียงตามทะเบียนเกม (เลขลำดับตรงๆ)
  'villager/variant': R.reg, 'wolf/variant': R.reg, 'wolf/sound_variant': R.reg, 'pig/variant': R.reg, 'pig/sound_variant': R.reg,
  'cow/variant': R.reg, 'cow/sound_variant': R.reg, 'chicken/variant': R.reg, 'chicken/sound_variant': R.reg,
  'zombie_nautilus/variant': R.reg, 'frog/variant': R.reg, 'cat/variant': R.reg, 'cat/sound_variant': R.reg,
  damage_type: R.reg, provides_pottery_pattern: R.reg,
  provides_banner_patterns: R.holderSet(R.reg),

  // --- กลุ่ม 1: คำอธิบาย / เอนแชนต์ / สกินแบบเก่า / การแสดงคำอธิบาย ---
  lore: R.list(R.text),
  // เอนแชนต์: จำนวนคู่ แล้ว (ชนิดเอนแชนต์, เลเวล) ทีละคู่
  enchantments: (r) => { const n = r.vi(); const o = []; for (let i = 0; i < n; i++) o.push([r.vi(), r.vi()]); return o },
  stored_enchantments: (r) => { const n = r.vi(); const o = []; for (let i = 0; i < n; i++) o.push([r.vi(), r.vi()]); return o },
  custom_model_data: (r) => ({ floats: R.list(R.float)(r), flags: R.list(R.bool)(r), strings: R.list(R.str)(r), colors: R.list(R.int)(r) }),
  tooltip_display: (r) => ({ hide: r.bool(), hidden: R.list(R.varint)(r) }),
  dyed_color: R.int,   // สีหนัง (RGB 4 ไบต์)

  // --- กลุ่ม 2: หัวผู้เล่น / ค่าพลังโจมตี-เกราะ ---
  // หัวผู้เล่น: true = โปรไฟล์เต็ม · false = บางส่วน (ชื่อ/uuid อาจไม่มี) แล้วตามด้วยสกินที่เปลี่ยน 4 ช่อง (มีหรือไม่มี)
  profile: (r) => {
    const prof = r.bool() ? gameProfile(r) : partialProfile(r)
    const skin = { body: R.opt(R.id)(r), cape: R.opt(R.id)(r), elytra: R.opt(R.id)(r), slim: R.opt(R.bool)(r) }
    return { prof, skin }
  },
  // ค่าพลัง: รายการของ (ชนิดค่าพลัง, ชื่อ, ค่า, วิธีคิด, ช่องที่ใส่, การแสดง)
  attribute_modifiers: R.list((r) => ({ attr: r.vi(), id: r.str(), amount: r.f64(), op: r.vi(), slot: r.vi(), display: attrDisplay(r) })),

  // --- กลุ่ม 3: อาหาร / การกิน / ยา / เครื่องมือ / ของสวมใส่ / อาวุธ ---
  food: (r) => ({ nutrition: r.vi(), saturation: r.f32(), always: r.bool() }),
  consumable: (r) => ({ secs: r.f32(), anim: r.vi(), sound: sound(r), particles: r.bool(), effects: R.list(consumeEffect)(r) }),
  potion_contents: (r) => ({ potion: R.opt(R.varint)(r), color: R.opt(R.int)(r), effects: R.list(effect)(r), name: R.opt(R.str)(r) }),
  suspicious_stew_effects: R.list((r) => ({ id: r.vi(), dur: r.vi() })),
  tool: (r) => ({ rules: R.list((x) => ({ blocks: R.holderSet(R.reg)(x), speed: R.opt(R.float)(x), correct: R.opt(R.bool)(x) }))(r), speed: r.f32(), dmgPerBlock: r.vi(), creative: r.bool() }),
  weapon: (r) => ({ dmgPerAttack: r.vi(), disableBlock: r.f32() }),
  equippable: (r) => ({
    slot: r.vi(), sound: sound(r), asset: R.opt(R.id)(r), overlay: R.opt(R.id)(r), entities: R.opt(R.holderSet(R.reg))(r),
    dispensable: r.bool(), swappable: r.bool(), damageOnHurt: r.bool(), equipOnInteract: r.bool(), shearable: r.bool(), shearSound: sound(r)
  }),
  use_cooldown: (r) => ({ secs: r.f32(), group: R.opt(R.id)(r) }),
  use_effects: (r) => ({ a: r.bool(), b: r.bool(), speed: r.f32() }),

  // --- กลุ่ม 4: ของที่มีไอเท็มซ้อน / หนังสือ / พลุ / ลายเกราะ / ธง / อื่นๆ ---
  container: R.list(R.opt(tpl)),           // กล่อง: ทีละช่อง (ช่องว่างได้)
  bundle_contents: R.list(tpl),
  charged_projectiles: R.list(tpl),
  use_remainder: tpl,
  sulfur_cube_content: tpl,
  pot_decorations: (r) => [R.opt(tpl)(r), R.opt(tpl)(r), R.opt(tpl)(r), R.opt(tpl)(r)],
  writable_book_content: R.list(filt(R.str)),
  written_book_content: (r) => ({ title: filt(R.str)(r), author: r.str(), gen: r.vi(), pages: R.list(filt(R.text))(r), resolved: r.bool() }),
  fireworks: (r) => ({ flight: r.vi(), explosions: R.list(fwExplosion)(r) }),
  firework_explosion: fwExplosion,
  trim: (r) => ({
    material: R.holder((x) => ({ asset: x.str(), desc: R.text(x) }))(r),
    pattern: R.holder((x) => ({ asset: x.str(), desc: R.text(x), decal: x.bool() }))(r)
  }),
  provides_trim_material: R.holder((x) => ({ asset: x.str(), desc: R.text(x) })),
  banner_patterns: R.list((r) => ({ pattern: R.holder((x) => ({ asset: x.str(), key: x.str() }))(r), color: r.vi() })),
  instrument: R.holder((r) => ({ sound: sound(r), dur: r.f32(), range: r.f32(), dmg: r.vi(), desc: R.text(r) })),
  jukebox_playable: R.holder((r) => ({ sound: sound(r), desc: R.text(r), len: r.f32(), comparator: r.vi() })),
  lodestone_tracker: (r) => ({ target: R.opt((x) => ({ dim: x.str(), pos: blockPos(x) }))(r), tracked: r.bool() }),
  block_state: (r) => { const n = r.vi(); const o = {}; for (let i = 0; i < n; i++) o[r.str()] = r.str(); return o },
  bees: R.list((r) => ({ entity: typedEntity(r), inHive: r.vi(), minTicks: r.vi() })),
  custom_data: R.nbt,
  entity_data: typedEntity,
  block_entity_data: typedEntity,
  bucket_entity_data: R.nbt,
  ominous_bottle_amplifier: R.varint,
  death_protection: R.list(consumeEffect),

  // --- กลุ่ม 5: ที่เหลือ ---
  can_place_on: R.list(blockPredicate),
  can_break: R.list(blockPredicate),
  damage_resistant: R.holderSet(R.reg),
  repairable: R.holderSet(R.reg),
  mob_visibility: (r) => ({ entities: R.holderSet(R.reg)(r), range: r.f32() }),
  enchantable: R.varint,
  villager_food: R.varint,
  block_transformer: R.reg,
  break_sound: sound,
  attack_range: (r) => ({ min: r.f32(), max: r.f32(), minCreative: r.f32(), maxCreative: r.f32(), margin: r.f32(), mobFactor: r.f32() }),
  attack_animation: (r) => ({ type: r.vi(), dur: r.vi() }),
  interact_animation: (r) => ({ type: r.vi(), dur: r.vi() }),
  blocks_attacks: (r) => ({
    delay: r.f32(), disableScale: r.f32(),
    reductions: R.list((x) => ({ angle: x.f32(), types: R.opt(R.holderSet(R.reg))(x), base: x.f32(), factor: x.f32() }))(r),
    itemDamage: { threshold: r.f32(), base: r.f32(), factor: r.f32() },
    bypassedBy: R.opt(R.holderSet(R.reg))(r), blockSound: R.opt(sound)(r), disableSound: R.opt(sound)(r)
  }),
  piercing_weapon: (r) => ({ dealsKnockback: r.bool(), dismounts: r.bool(), sound: R.opt(sound)(r), hitSound: R.opt(sound)(r) }),
  kinetic_weapon: (r) => ({
    contactTicks: r.vi(), delayTicks: r.vi(), dismount: R.opt(kCond)(r), knockback: R.opt(kCond)(r), damage: R.opt(kCond)(r),
    forward: r.f32(), multiplier: r.f32(), sound: R.opt(sound)(r), hitSound: R.opt(sound)(r)
  }),
  compostable: (r) => ({ layers: rInt(r) }),
  cooking_fuel: (r) => ({ burn: rInt(r), speed: rFloat(r) }),
  brewing_fuel: (r) => ({ amount: rInt(r), speed: rFloat(r) }),
  'painting/variant': R.holder((r) => ({ w: r.vi(), h: r.vi(), asset: r.str(), title: optText(r), author: optText(r) })),
  // ป้าย: 4 บรรทัดพอดี (ไม่มีตัวบอกจำนวน) + 4 บรรทัดที่กรองแล้ว (มีหรือไม่มี) + สี + เรืองแสง
  sign_text_front: (r) => ({ lines: [R.text(r), R.text(r), R.text(r), R.text(r)], filtered: R.opt((x) => [R.text(x), R.text(x), R.text(x), R.text(x)])(r), color: r.vi(), glow: r.bool() }),
  sign_text_back: (r) => ({ lines: [R.text(r), R.text(r), R.text(r), R.text(r)], filtered: R.opt((x) => [R.text(x), R.text(x), R.text(x), R.text(x)])(r), color: r.vi(), glow: r.bool() })
}

// ---------- ผูกชื่อกับเลขชนิดตามเวอร์ชัน ----------
const BY_VER = {}
function table(ver) {
  if (BY_VER[ver]) return BY_VER[ver]
  const names = require('../packets/' + ver + '-components.json')   // [ชื่อ ตามลำดับเลขชนิด]
  const t = { names, read: names.map(n => C[n] || null) }
  BY_VER[ver] = t
  return t
}

// ข้อมูลแนบที่เปลี่ยนจากค่าตั้งต้น: เพิ่ม n ชิ้น (ชนิด + ข้อมูล) แล้วลบ m ชิ้น (แค่ชนิด)
let CUR = '26.3'   // เวอร์ชันที่กำลังอ่าน (ใช้กับไอเท็มซ้อนข้างใน)
function readPatch(r, ver) {
  ver = ver || CUR; CUR = ver
  const add = r.vi(), rem = r.vi()
  const t = table(ver)
  let comps = null
  for (let i = 0; i < add; i++) {
    const k = r.vi()
    const f = t.read[k]
    if (!f) throw new UnknownComponent(k, t.names[k])
    comps = comps || {}
    comps[t.names[k]] = f(r)
  }
  for (let i = 0; i < rem; i++) r.vi()   // ข้อมูลที่ถูกลบออก: แค่เลขชนิด
  return comps
}

// อ่านไอเท็ม 1 ช่อง · คืน null = ช่องว่าง
function readSlot(r, ver) {
  const count = r.vi()
  if (count <= 0) return null
  const item = r.vi()
  return { item, count, comps: readPatch(r, ver) }
}
// ไอเท็มที่ซ้อนอยู่ข้างในของอื่น (ItemStackTemplate): ชนิด → จำนวน → ข้อมูลแนบ
function readTemplate(r, ver) { const item = r.vi(), count = r.vi(); return { item, count, comps: readPatch(r, ver) } }

module.exports = { readSlot, readTemplate, UnknownComponent, C, R, table }