import fs from 'node:fs'

const ID_SEGMENT = 0x18538067
const ID_INFO = 0x1549a966
const ID_TIMECODE_SCALE = 0x2ad7b1
const ID_DURATION = 0x4489
const MAX_PARSE_BYTES = 1024 * 1024

function readId(buf, pos) {
  const first = buf[pos]
  if (first === undefined) return null
  let len = 1
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len += 1
  if (len > 4 || pos + len > buf.length) return null
  let value = 0
  for (let i = 0; i < len; i += 1) value = value * 256 + buf[pos + i]
  return { value, len }
}

function readSize(buf, pos) {
  const first = buf[pos]
  if (first === undefined) return null
  let len = 1
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len += 1
  if (len > 8 || pos + len > buf.length) return null
  let value = first & (0x7f >> (len - 1))
  for (let i = 1; i < len; i += 1) value = value * 256 + buf[pos + i]
  const unknown = value === 2 ** (7 * len) - 1
  return { value, len, unknown }
}

function readUnsigned(buf, pos, len) {
  let value = 0
  for (let i = 0; i < len; i += 1) value = value * 256 + buf[pos + i]
  return value
}

function parseInfo(buf, start, end) {
  let pos = start
  let timecodeScale = 1000000
  let duration = null
  while (pos < end) {
    const id = readId(buf, pos)
    if (!id) break
    const size = readSize(buf, pos + id.len)
    if (!size) break
    const dataStart = pos + id.len + size.len
    const dataEnd = size.unknown ? end : Math.min(end, dataStart + size.value)
    if (dataEnd > end || dataStart > end) break
    if (id.value === ID_TIMECODE_SCALE && dataEnd > dataStart) {
      timecodeScale = readUnsigned(buf, dataStart, Math.min(8, dataEnd - dataStart))
    } else if (id.value === ID_DURATION && dataEnd > dataStart) {
      const n = dataEnd - dataStart
      if (n === 4) duration = buf.readFloatBE(dataStart)
      else if (n === 8) duration = buf.readDoubleBE(dataStart)
    }
    if (dataEnd <= pos) break
    pos = dataEnd
  }
  return { timecodeScale, duration }
}

function scan(buf, start, end, depth = 0) {
  let pos = start
  while (pos < end) {
    const id = readId(buf, pos)
    if (!id) return null
    const size = readSize(buf, pos + id.len)
    if (!size) return null
    const dataStart = pos + id.len + size.len
    const dataEnd = size.unknown ? end : Math.min(end, dataStart + size.value)
    if (dataStart > end || dataEnd <= pos) return null
    if (id.value === ID_INFO) return parseInfo(buf, dataStart, dataEnd)
    if (id.value === ID_SEGMENT && depth < 2) {
      const info = scan(buf, dataStart, dataEnd, depth + 1)
      if (info) return info
    }
    pos = dataEnd
  }
  return null
}

/** 读取 WebM 的 EBML Info/Duration（秒）；读不出来返回 null。 */
export function readWebmDurationSeconds(filePath) {
  let fd = null
  try {
    fd = fs.openSync(filePath, 'r')
    const st = fs.fstatSync(fd)
    const length = Math.min(st.size, MAX_PARSE_BYTES)
    if (length < 32) return null
    const buf = Buffer.allocUnsafe(length)
    fs.readSync(fd, buf, 0, length, 0)
    const info = scan(buf, 0, length)
    if (!info || !Number.isFinite(info.duration) || info.duration <= 0) return null
    const scale = Number.isFinite(info.timecodeScale) && info.timecodeScale > 0 ? info.timecodeScale : 1000000
    const seconds = (info.duration * scale) / 1e9
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {}
    }
  }
}
