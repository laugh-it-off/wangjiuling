#!/usr/bin/env node
/**
 * 把一个装了 webm/动图的目录，一键做成 skins 下的 sprite 形象包。
 *
 * 用法：
 *   node scripts/import-sprite.mjs <源目录> <皮肤id> [--name 显示名] [--dry]
 *
 * 例：
 *   node scripts/import-sprite.mjs "D:\sprites\webm" demo --name "示例形象"
 *
 * 说明：
 * - 支持 .webm / .mp4 / .webp / .apng / .gif；
 * - 按文件名里的关键词自动映射语义（待机→state.idle、跑/走→state.walk、睡→state.sleep…），
 *   没映射上的原样拷过去，并写进同目录的 动画清单.md，留给行为调度器挑；
 * - 已存在的 skin.json 会被覆盖，先备份为 skin.json.bak。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
const dry = args.includes('--dry')
let displayName = ''
const positional = []
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--dry') continue
  if (a === '--name') {
    displayName = args[++i] || ''
    continue
  }
  if (a.startsWith('--name=')) {
    displayName = a.slice('--name='.length)
    continue
  }
  if (a.startsWith('--')) continue
  positional.push(a)
}
const [srcDir, skinId] = positional

if (!srcDir || !skinId) {
  console.error('用法: node scripts/import-sprite.mjs <源目录> <皮肤id> [--name 显示名] [--dry]')
  process.exit(1)
}

const EXT = /\.(webm|mp4|webp|apng|gif)$/i

// 关键词 → 语义名（按顺序匹配，先命中先用）
const RULES = [
  // 越具体的放前面，避免"点击回应-傲娇生气"被当成 happy
  [/点击回应-元气挥手/i, 'emote.happy'],
  [/点击回应-害羞惊讶/i, 'emote.shy'],
  [/点击回应-开心跃动/i, 'emote.excited'],
  [/点击回应-挠痒咯咯笑/i, 'emote.laugh'],
  [/点击回应-傲娇生气/i, 'emote.angry'],
  [/点击回应-/, 'emote.happy'],
  [/睡觉-循环/i, 'state.sleep'],
  [/睡觉-开始/i, 'state.sleep.start'],
  [/睡觉-起来/i, 'state.sleep.end'],
  [/打瞌睡|困/i, 'state.sleep'],
  [/开心小跑/i, 'state.walk'],
  [/原地漂浮踏步|走/i, 'state.walk.slow'],
  [/待机呼吸|呼吸|idle|站立/i, 'state.idle'],
  [/东张西望|发呆|思考/i, 'emote.think'],
  [/月饼|零食|吃/i, 'emote.eat'],
  [/写代码|敲击|工作/i, 'emote.work'],
  [/魔方|抛接|玩具|玩/i, 'emote.play'],
  [/生气|怒/i, 'emote.angry'],
  [/伤心|哭/i, 'emote.sad'],
  [/躺|趴|翻身/i, 'state.lie'],
  [/跑/i, 'state.walk']
]

function pickSemantic(file) {
  for (const [re, sem] of RULES) if (re.test(file)) return sem
  return ''
}

const src = path.resolve(ROOT, srcDir)
if (!fs.existsSync(src)) {
  console.error('源目录不存在:', src)
  process.exit(1)
}

const files = fs
  .readdirSync(src, { withFileTypes: true })
  .filter((d) => d.isFile() && EXT.test(d.name))
  .map((d) => d.name)
  .sort()

if (!files.length) {
  console.error('源目录里没有可用的素材（webm/mp4/webp/apng/gif）')
  process.exit(1)
}

const mapped = new Map()
const used = new Set()

// 精选映射：把场景/彩蛋动作也接进行为池（见需求 §38「彩蛋动作池」）
const EXTRA_MAP = {
  优雅女仆舞: 'emote.dance',
  可爱宅舞: 'emote.dance.cute',
  轻快摇摆舞: 'emote.dance.swing',
  超大伸懒腰: 'emote.stretch',
  哈欠连天: 'emote.yawn',
  被吓一跳: 'emote.startle',
  原地重力下蹲压缩: 'emote.squat',
  '小幅度原地360度旋转展示': 'emote.spin',
  原地敲击桌面互动: 'emote.knock',
  原地跳跃抓碎头顶物品: 'emote.jump',
  原地专心玩魔方: 'emote.game',
  下五子棋: 'emote.chess',
  凭空生花: 'emote.magic',
  动物环绕: 'emote.summon',
  鲸鱼吐泡泡特效: 'emote.bubble',
  蓝鲸现世: 'emote.whale',
  撸猫: 'emote.cat',
  照镜子: 'emote.mirror',
  悠闲哼歌: 'emote.hum',
  小提琴演奏: 'emote.violin',
  吹笛子: 'emote.flute',
  '余额-钱袋满溢': 'emote.rich',
  '余额-分文不剩': 'emote.poor',
  '余额-数金皱眉': 'emote.count',
  偷吃零食被抓住: 'emote.snack',
  '碎碎念-发呆碎碎念': 'emote.mutter',
  '工作状态-垂头叹气冒汗': 'emote.work.tired',
  '工作状态-忙碌点按': 'emote.work.busy',
  '工作状态-雀跃庆祝': 'emote.work.celebrate',
  写福字: 'emote.write',
  放风筝: 'emote.kite',
  放烟花: 'emote.fireworks',
  堆雪人: 'emote.snowman',
  晨间刷牙: 'emote.brush',
  '被鼠标拖拽悬空反馈': 'emote.dragged',
  '碰撞回应-眩晕扶额': 'emote.collide',
  螃蟹走路: 'emote.crab',
  原地左转奔跑: 'emote.walk.fast'
}

for (const [name, sem] of Object.entries(EXTRA_MAP)) {
  const f = files.find((x) => x === name + '.webm' || x === name)
  if (f && !mapped.has(sem) && !used.has(f)) {
    mapped.set(sem, f)
    used.add(f)
  }
}

// 规则优先：按 RULES 顺序挑，先命中的规则优先（避免"打瞌睡"抢走 state.sleep）
for (const [re, sem] of RULES) {
  if (mapped.has(sem)) continue
  const f = files.find((x) => !used.has(x) && re.test(x))
  if (f) {
    mapped.set(sem, f)
    used.add(f)
  }
}
const unmapped = files.filter((f) => !used.has(f))

// 没有 idle 就退而求其次
if (!mapped.has('state.idle')) {
  const first = files[0]
  mapped.set('state.idle', first)
  const i = unmapped.indexOf(first)
  if (i >= 0) unmapped.splice(i, 1)
}

const isAllMedia = files.every((f) => /\.(webm|mp4|webp|apng|gif)$/i.test(f))
const skinDir = path.join(ROOT, 'skins', skinId)
const mediaDir = path.join(skinDir, 'webm')

// 只有"常驻状态"才循环；emote.* 一律一次性，播完回 idle
const LOOPING = new Set(['state.idle', 'state.sleep', 'state.walk', 'state.walk.slow', 'state.lie'])
const animations = {}
for (const [sem, file] of mapped) {
  animations[sem] = { file: 'webm/' + file, loop: LOOPING.has(sem) }
}

// 睡觉是"入睡 → 循环 → 醒来"三段接力，合成一条 seq（见需求 §12.3）
if (animations['state.sleep.start'] && animations['state.sleep'] && animations['state.sleep.end']) {
  const seq = [
    { file: animations['state.sleep.start'].file, loop: false },
    { file: animations['state.sleep'].file, loop: true },
    { file: animations['state.sleep.end'].file, loop: false }
  ]
  // 注意：start/end 必须保留成独立条目，否则 pet-play state.sleep.end 找不到，会降级成 idle
  animations['state.sleep'] = { seq }
}

const skinJson = {
  id: skinId,
  name: displayName || skinId,
  renderer: 'sprite',
  window: { width: 640, height: 360 },
  animations,
  capabilities: Object.keys(animations)
}

console.log(`源目录: ${src}`)
console.log(`素材: ${files.length} 个，自动映射 ${mapped.size} 个，未映射 ${unmapped.length} 个`)
for (const [sem, file] of mapped) console.log(`  ${sem.padEnd(12)} → ${file}`)
if (unmapped.length) console.log(`  未映射示例: ${unmapped.slice(0, 5).join(', ')}${unmapped.length > 5 ? ' …' : ''}`)

if (dry) {
  console.log('\n--dry：只预览，不写文件')
  process.exit(0)
}

fs.mkdirSync(mediaDir, { recursive: true })
for (const f of files) fs.copyFileSync(path.join(src, f), path.join(mediaDir, f))

const skinFile = path.join(skinDir, 'skin.json')
if (fs.existsSync(skinFile)) fs.copyFileSync(skinFile, skinFile + '.bak')
fs.writeFileSync(skinFile, JSON.stringify(skinJson, null, 2) + '\n', 'utf8')

const catalog = [
  `# ${skinJson.name} 动画清单`,
  '',
  `导入时间：${new Date().toISOString()}`,
  `源目录：${src}`,
  '',
  '| # | 文件 | 大小 KB | 语义 |',
  '|---|---|---|---|'
]
const semOf = new Map([...mapped].map(([sem, f]) => [f, sem]))
files.forEach((f, i) => {
  const st = fs.statSync(path.join(mediaDir, f))
  catalog.push(`| ${i + 1} | ${f} | ${Math.round(st.size / 1024)} | ${semOf.get(f) || '-'} |`)
})
fs.writeFileSync(path.join(skinDir, '动画清单.md'), catalog.join('\r\n') + '\r\n', 'utf8')

console.log(`\n完成：skins\\${skinId}\\  (${files.length} 个素材，skin.json + 动画清单.md)`)
console.log('托盘 → 形象 → 选它即可（需要重启桌宠加载新皮肤）')
