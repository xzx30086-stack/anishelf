import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Generates a valid 256x256 PNG and Vista+ Windows .ico file with zero external dependencies
 * so electron-builder embeds a crisp indigo AniShelf app icon.
 */
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function generateIconPng(size = 256) {
  const raw = Buffer.alloc(size * (1 + size * 4))
  const radius = size * 0.22

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4)
    raw[rowStart] = 0 // filter: None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4

      // Rounded squircle mask
      const dx = Math.max(0, Math.max(radius - x, x - (size - 1 - radius)))
      const dy = Math.max(0, Math.max(radius - y, y - (size - 1 - radius)))
      const dist = Math.hypot(dx, dy)
      if (dist > radius) {
        raw[px] = 0
        raw[px + 1] = 0
        raw[px + 2] = 0
        raw[px + 3] = 0
        continue
      }

      const edgeAlpha = dist > radius - 1.5 ? Math.max(0, Math.min(1, radius - dist)) : 1

      // Smooth indigo-violet gradient background (#4f46e5 -> #312e81)
      const t = (x * 0.35 + y * 0.65) / size
      let r = Math.round(92 - 42 * t)
      let g = Math.round(86 - 40 * t)
      let b = Math.round(238 - 65 * t)

      // Center play-triangle + shelf bar motif in crisp white
      const nx = x / size
      const ny = y / size
      const inPlayTriangle =
        nx >= 0.36 &&
        nx <= 0.68 &&
        Math.abs(ny - 0.46) <= (0.68 - nx) * 0.62
      const inShelfBar =
        nx >= 0.28 && nx <= 0.72 && ny >= 0.72 && ny <= 0.78

      if (inPlayTriangle || inShelfBar) {
        r = 255
        g = 255
        b = 255
      }

      raw[px] = r
      raw[px + 1] = g
      raw[px + 2] = b
      raw[px + 3] = Math.round(edgeAlpha * 255)
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const compressed = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function wrapPngInIco(pngBuf) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // ICO type
  header.writeUInt16LE(1, 4) // 1 image

  const entry = Buffer.alloc(16)
  entry[0] = 0 // 256px
  entry[1] = 0 // 256px
  entry[2] = 0
  entry[3] = 0
  entry.writeUInt16LE(1, 4) // planes
  entry.writeUInt16LE(32, 6) // bpp
  entry.writeUInt32LE(pngBuf.length, 8)
  entry.writeUInt32LE(22, 12) // offset 6 + 16

  return Buffer.concat([header, entry, pngBuf])
}

const resourcesDir = path.resolve(__dirname, '../resources')
fs.mkdirSync(resourcesDir, { recursive: true })
const png = generateIconPng(256)
const ico = wrapPngInIco(png)

fs.writeFileSync(path.join(resourcesDir, 'icon.png'), png)
fs.writeFileSync(path.join(resourcesDir, 'icon.ico'), ico)
console.log('Generated resources/icon.png and resources/icon.ico')
