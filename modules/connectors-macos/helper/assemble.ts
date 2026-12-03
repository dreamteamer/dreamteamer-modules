// assemble — the universal dt-voice-memos-helper, joined from its two thin slices the way `lipo -create` joins
// them, by node alone: the package build runs this on any runner (Ubuntu included), where there is no lipo and
// no swiftc. Each slice was built, stripped and signed with the hardened runtime on its own by build.sh, and is
// committed; the universal file is only a fat header in front of them, so it carries both signatures untouched.
//
//   node helper/assemble.ts                          helper/slices/* → helper/dt-voice-memos-helper, each slice
//                                                    and the result checked against helper.lock.json
//   node helper/assemble.ts --out <file> <slice>…    those slices → <file>, no lock (build.sh's rebuild)
//
// The layout is lipo's (cctools): a big-endian fat_header (magic 0xcafebabe, the count), one 20-byte fat_arch
// per slice (cputype, cpusubtype without its capability bits, offset, size, align as a power of two), the
// slices sorted by alignment, each at the first offset past the one before that is a multiple of its
// alignment, zeros between. lipo aligns an arm64 slice to 2^14 and an x86_64 slice to 2^12.
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe
const CPU_SUBTYPE_MASK = 0xff000000
/** The two architectures this helper ships, by Mach-O cputype, with the alignment lipo gives each. */
const ARCHES: Record<number, { name: string; align: number }> = {
  0x01000007: { name: "x86_64", align: 12 },
  0x0100000c: { name: "arm64", align: 14 },
}

interface Slice {
  name: string
  cputype: number
  cpusubtype: number
  align: number
  bytes: Buffer
}

function readSlice(bytes: Buffer, label: string): Slice {
  if (bytes.length < 32 || bytes.readUInt32LE(0) !== MH_MAGIC_64)
    throw new Error(`${label} is not a thin 64-bit Mach-O file`)
  const cputype = bytes.readUInt32LE(4)
  const arch = ARCHES[cputype]
  if (!arch) throw new Error(`${label} is for cputype 0x${cputype.toString(16)}, not x86_64 or arm64`)
  const cpusubtype = (bytes.readUInt32LE(8) & ~CPU_SUBTYPE_MASK) >>> 0
  return { name: arch.name, cputype, cpusubtype, align: arch.align, bytes }
}

const roundUp = (n: number, align: number) => Math.ceil(n / 2 ** align) * 2 ** align

/** The universal file of these thin slices, byte for byte what `lipo -create` writes. */
export function assemble(slices: Buffer[]): Buffer {
  const read = slices.map((b, i) => readSlice(b, `slice ${i + 1}`))
  if (new Set(read.map(s => s.cputype)).size !== read.length) throw new Error("two slices of one architecture")
  // lipo sorts by alignment (the smallest first), so the larger alignment's padding comes once
  read.sort((a, b) => a.align - b.align || a.cputype - b.cputype)
  const headerSize = 8 + 20 * read.length
  const offsets: number[] = []
  let end = headerSize
  for (const s of read) {
    const at = roundUp(end, s.align)
    offsets.push(at)
    end = at + s.bytes.length
  }
  const out = Buffer.alloc(end)
  out.writeUInt32BE(FAT_MAGIC, 0)
  out.writeUInt32BE(read.length, 4)
  read.forEach((s, i) => {
    const at = 8 + 20 * i
    out.writeUInt32BE(s.cputype, at)
    out.writeUInt32BE(s.cpusubtype, at + 4)
    out.writeUInt32BE(offsets[i], at + 8)
    out.writeUInt32BE(s.bytes.length, at + 12)
    out.writeUInt32BE(s.align, at + 16)
    s.bytes.copy(out, offsets[i])
  })
  return out
}

const sha256 = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex")

/** Write `bytes` to `out` whole: a `.part` beside it, mode 0755, renamed into place. */
function writeWhole(out: string, bytes: Buffer) {
  const part = `${out}.part`
  fs.rmSync(part, { force: true })
  fs.writeFileSync(part, bytes, { mode: 0o755 })
  fs.chmodSync(part, 0o755)
  fs.renameSync(part, out)
}

const HERE = path.dirname(fileURLToPath(import.meta.url))

/**
 * The package's helper from its committed slices, each checked against the lock's `slices` pin and the result
 * against its `sha256`; nothing is left at the helper's path when a check fails.
 */
export function assembleShipped(dir = HERE): string {
  const lock = JSON.parse(fs.readFileSync(path.join(dir, "helper.lock.json"), "utf8"))
  const out = path.join(dir, "dt-voice-memos-helper")
  fs.rmSync(out, { force: true })
  const slices = Object.entries({
    arm64: path.join(dir, "slices", "dt-voice-memos-helper.arm64"),
    x86_64: path.join(dir, "slices", "dt-voice-memos-helper.x86_64"),
  }).map(([arch, file]) => {
    const bytes = fs.readFileSync(file)
    const pinned = lock.slices?.[arch]
    if (sha256(bytes) !== pinned)
      throw new Error(`the ${arch} slice is not its pin in helper.lock.json (${sha256(bytes)}, pinned ${pinned})`)
    return bytes
  })
  const universal = assemble(slices)
  if (sha256(universal) !== lock.sha256)
    throw new Error(
      `the assembled helper is not its pin in helper.lock.json (${sha256(universal)}, pinned ${lock.sha256})`
    )
  writeWhole(out, universal)
  return out
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2)
  try {
    if (args[0] === "--out") {
      if (!args[1] || args.length < 3) throw new Error("usage: assemble.ts --out <file> <slice> <slice>…")
      writeWhole(path.resolve(args[1]), assemble(args.slice(2).map(f => fs.readFileSync(f))))
    } else if (args.length === 0) {
      assembleShipped()
    } else throw new Error("usage: assemble.ts | assemble.ts --out <file> <slice> <slice>…")
  } catch (e) {
    console.error(`✖ assemble: ${(e as Error).message}`)
    process.exit(1)
  }
}
